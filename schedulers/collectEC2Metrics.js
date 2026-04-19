const { DateTime } = require('luxon');
const logger = require('../../../utils/logger');
const { pool } = require('../../../config/db');
const {
  checkSnapshotExists,
  bulkInsertInstanceMetrics
} = require('../db/ec2AnalyticsRepository');
const {
  bulkInsertHourlyInstanceMetrics,
  getOvernightHourlyMetrics
} = require('../db/ec2HourlyAnalyticsRepository');
const {
  getAllEC2InstancesFromAWS,
  getInstanceActualState,
  batchGetInstanceMetadata,
  batchGetAttachedVolumes,
  getInstanceSpecs
} = require('../../../aws/ec2ActualState');
const { getInstanceMetricsForPeriod } = require('../../../aws/cloudwatch');
const { calculateInstanceCost } = require('../utils/calculateInstanceCost');

const REGION = 'ap-south-1';

function getHourlyWindow() {
  const now = DateTime.now().setZone('Asia/Kolkata');
  
  const currentHour = now.startOf('hour');
  const previousHour = currentHour.minus({ hours: 1 });
  
  return {
    startTime: previousHour.toUTC().toISO(),
    endTime: currentHour.toUTC().toISO(),
    metricTimestamp: previousHour.toFormat('yyyy-MM-dd HH:mm:ss')
  };
}

function getOvernightPeriod(date) {
  const currentDate = DateTime.fromFormat(date, 'yyyy-MM-dd', { zone: 'Asia/Kolkata' });
  const previousDate = currentDate.minus({ days: 1 });
  
  const startTime = previousDate.set({ hour: 22, minute: 0, second: 0, millisecond: 0 });
  const endTime = currentDate.set({ hour: 7, minute: 0, second: 0, millisecond: 0 });
  
  return {
    startTime: startTime.toFormat('yyyy-MM-dd HH:mm:ss'),
    endTime: endTime.toFormat('yyyy-MM-dd HH:mm:ss'),
    startTimeUTC: startTime.toUTC().toISO(),
    endTimeUTC: endTime.toUTC().toISO()
  };
}

function aggregateHourlyMetrics(hourlyData) {
  if (!hourlyData || hourlyData.length === 0) {
    return null;
  }

  const sum = (arr) => arr.reduce((a, b) => a + b, 0);
  const avg = (arr) => arr.length > 0 ? sum(arr) / arr.length : 0;

  return {
    avg_cpu_utilization: parseFloat(avg(hourlyData.map(h => parseFloat(h.avg_cpu_utilization) || 0)).toFixed(2)),
    total_cost: parseFloat(sum(hourlyData.map(h => parseFloat(h.approx_cost) || 0)).toFixed(4))
  };
}

function isJenkinsInstance(instanceName) {
  if (!instanceName) return false;
  return instanceName.toLowerCase().includes('jenkins');
}

function filterExcludedInstances(metadataMap) {
  const excludedInstanceIds = [];
  const includedInstanceIds = [];

  for (const [instanceId, metadata] of Object.entries(metadataMap)) {
    if (isJenkinsInstance(metadata.instance_name)) {
      excludedInstanceIds.push(instanceId);
      continue;
    }
    if (metadata.is_asg_instance) {
      excludedInstanceIds.push(instanceId);
      continue;
    }
    includedInstanceIds.push(instanceId);
  }

  return { includedInstanceIds, excludedInstanceIds };
}

async function collectHourlyEC2Metrics() {
  const collectionStart = Date.now();
  
  try {
    const { startTime, endTime, metricTimestamp } = getHourlyWindow();
    
    logger.info('Starting hourly EC2 metrics collection', { 
      startTime, 
      endTime,
      metricTimestamp
    });

    const awsInstanceIds = await getAllEC2InstancesFromAWS();
    logger.info(`Found ${awsInstanceIds.length} EC2 instances from AWS`);

    if (awsInstanceIds.length === 0) {
      logger.info('No EC2 instances found in AWS');
      return {
        success: true,
        metric_timestamp: metricTimestamp,
        instances_processed: 0,
        total_time_ms: Date.now() - collectionStart
      };
    }

    const metadataMap = await batchGetInstanceMetadata(awsInstanceIds);
    const { includedInstanceIds, excludedInstanceIds } = filterExcludedInstances(metadataMap);

    if (excludedInstanceIds.length > 0) {
      logger.info(`Excluded ${excludedInstanceIds.length} instances (jenkins/ASG)`);
    }

    if (includedInstanceIds.length === 0) {
      logger.info('No EC2 instances to process after filtering');
      return {
        success: true,
        metric_timestamp: metricTimestamp,
        instances_processed: 0,
        instances_excluded: excludedInstanceIds.length,
        total_time_ms: Date.now() - collectionStart
      };
    }

    const volumesMap = await batchGetAttachedVolumes(includedInstanceIds);

    const instanceMetrics = [];

    for (const instanceId of includedInstanceIds) {
      const instanceState = await getInstanceActualState(instanceId);
      
      if (!instanceState) {
        logger.warn(`Could not get instance state from AWS: ${instanceId}`);
        continue;
      }

      const actualStatus = instanceState.state === 'running' ? 'running' : 'stopped';
      const metadata = metadataMap[instanceId];
      const os = metadata?.platform || 'Linux';
      const attachedVolumes = volumesMap[instanceId] || [];

      let cpu = 0;
      if (actualStatus === 'running') {
        const metrics = await getInstanceMetricsForPeriod(instanceId, startTime, endTime);
        cpu = metrics.cpu;
      }

      const specs = await getInstanceSpecs(instanceState.instanceType, REGION, os);
      const isStopped = actualStatus !== 'running';
      const costResult = await calculateInstanceCost(instanceState.instanceType, os, attachedVolumes, 1, isStopped);

      instanceMetrics.push({
        instance_id: instanceId,
        instance_name: instanceState.instanceName,
        instance_type: instanceState.instanceType,
        os: os,
        vcpus: specs.vcpus,
        memory_gib: specs.memory_gib,
        metric_timestamp: metricTimestamp,
        avg_cpu_utilization: cpu,
        attached_volumes: attachedVolumes,
        approx_cost: costResult.total_cost,
        actual_status: actualStatus
      });
    }

    const insertResult = await bulkInsertHourlyInstanceMetrics(instanceMetrics);

    const totalTime = Date.now() - collectionStart;
    logger.info('Hourly EC2 metrics collection completed successfully', {
      metric_timestamp: metricTimestamp,
      instances_processed: includedInstanceIds.length,
      instances_excluded: excludedInstanceIds.length,
      metrics_inserted: insertResult.inserted,
      metrics_updated: insertResult.updated,
      total_time_ms: totalTime
    });

    return {
      success: true,
      metric_timestamp: metricTimestamp,
      instances_processed: includedInstanceIds.length,
      instances_excluded: excludedInstanceIds.length,
      metrics_inserted: insertResult.inserted,
      metrics_updated: insertResult.updated,
      total_time_ms: totalTime
    };

  } catch (error) {
    logger.error('Hourly EC2 metrics collection failed', { error: error.message });
    throw error;
  }
}

async function collectOvernightEC2Metrics() {
  const startTime = Date.now();
  
  try {
    const currentDate = DateTime.now().setZone('Asia/Kolkata').toFormat('yyyy-MM-dd');
    logger.info('Starting overnight EC2 metrics collection', { date: currentDate });

    const snapshotExists = await checkSnapshotExists(currentDate);
    if (!snapshotExists) {
      logger.warn(`EC2 snapshot does not exist for date: ${currentDate}`);
      return { 
        success: false, 
        reason: 'snapshot_not_found', 
        date: currentDate 
      };
    }

    const awsInstanceIds = await getAllEC2InstancesFromAWS();
    logger.info(`Found ${awsInstanceIds.length} EC2 instances from AWS`);

    if (awsInstanceIds.length === 0) {
      logger.info('No EC2 instances found in AWS');
      return {
        success: true,
        date: currentDate,
        instances_processed: 0,
        total_time_ms: Date.now() - startTime
      };
    }

    const metadataMap = await batchGetInstanceMetadata(awsInstanceIds);
    const { includedInstanceIds, excludedInstanceIds } = filterExcludedInstances(metadataMap);

    if (excludedInstanceIds.length > 0) {
      logger.info(`Excluded ${excludedInstanceIds.length} instances (jenkins/ASG)`);
    }

    const { startTime: overnightStart, endTime: overnightEnd } = getOvernightPeriod(currentDate);
    logger.info('EC2 overnight period calculated', { 
      startTime: overnightStart, 
      endTime: overnightEnd 
    });

    const client = await pool.connect();
    let instanceSnapshotMap = {};
    try {
      const snapshotQuery = `
        SELECT instance_id, instance_name, instance_type, protection_type
        FROM inventory_ec2.daily_instance_snapshots
        WHERE snapshot_date = $1;
      `;
      const snapshotResult = await client.query(snapshotQuery, [currentDate]);
      snapshotResult.rows.forEach(row => {
        instanceSnapshotMap[row.instance_id] = row;
      });
    } finally {
      client.release();
    }

    const volumesMap = await batchGetAttachedVolumes(includedInstanceIds);

    const instanceMetrics = [];
    let skippedInstances = 0;

    for (const instanceId of includedInstanceIds) {
      const instanceState = await getInstanceActualState(instanceId);
      
      if (!instanceState) {
        logger.warn(`Could not get instance state from AWS: ${instanceId}`);
        continue;
      }

      const actualStatus = instanceState.state === 'running' ? 'running' : 'stopped';
      const snapshotInstance = instanceSnapshotMap[instanceId] || null;

      const protectedTypes = ['custom_schedule', '24/7', 'daily_exception'];
      const hasProtectedSchedule = snapshotInstance && protectedTypes.includes(snapshotInstance.protection_type);

      let turnedOnByConsole = false;
      let turnedOffByConsole = false;

      if (!snapshotInstance) {
        if (actualStatus === 'stopped') {
          skippedInstances++;
          continue;
        }
        turnedOnByConsole = true;
        logger.info(`Instance not in snapshot (new instance): ${instanceState.instanceName}`);
      } else {
        if (actualStatus === 'stopped' && hasProtectedSchedule) {
          turnedOffByConsole = true;
          logger.info(`Instance turned off by console: ${instanceState.instanceName} (protection_type: ${snapshotInstance.protection_type})`);
        }
      }

      const hourlyData = await getOvernightHourlyMetrics(instanceId, overnightStart, overnightEnd);

      if (hourlyData.length < 9) {
        logger.warn(`Incomplete hourly data for EC2 instance ${instanceId}`, {
          expected: 9,
          found: hourlyData.length,
          date: currentDate
        });
      }

      const runningHourlyData = hourlyData.filter(h => h.actual_status === 'running');

      if (!turnedOnByConsole && snapshotInstance && !hasProtectedSchedule) {
        const wasRunningAnyHour = hourlyData.some(h => h.actual_status === 'running');
        if (wasRunningAnyHour) {
          turnedOnByConsole = true;
          logger.info(`Instance turned on by console (detected from hourly data): ${instanceState.instanceName} (protection_type: ${snapshotInstance.protection_type})`);
        }
      }

      if (runningHourlyData.length === 0 && !hasProtectedSchedule && !turnedOnByConsole) {
        logger.info(`No running hours for EC2 instance: ${instanceId}, skipping daily metrics`);
        skippedInstances++;
        continue;
      }

      const aggregated = runningHourlyData.length > 0 
        ? aggregateHourlyMetrics(runningHourlyData)
        : { avg_cpu_utilization: 0, total_cost: 0 };

      const totalCost = parseFloat(hourlyData.reduce((sum, h) => sum + parseFloat(h.approx_cost || 0), 0).toFixed(4));

      const metadata = metadataMap[instanceId];
      const os = metadata?.platform || 'Linux';
      const attachedVolumes = volumesMap[instanceId] || [];
      const specs = await getInstanceSpecs(instanceState.instanceType, REGION, os);

      instanceMetrics.push({
        instance_id: instanceId,
        instance_name: instanceState.instanceName,
        instance_type: instanceState.instanceType,
        os: os,
        vcpus: specs.vcpus,
        memory_gib: specs.memory_gib,
        date: currentDate,
        avg_cpu_utilization: aggregated.avg_cpu_utilization,
        attached_volumes: attachedVolumes,
        approx_cost: totalCost,
        turned_on_by_aws_console: turnedOnByConsole,
        turned_off_by_aws_console: turnedOffByConsole,
        actual_status: actualStatus
      });
    }

    const insertResult = await bulkInsertInstanceMetrics(instanceMetrics);

    const totalTime = Date.now() - startTime;
    logger.info('Overnight EC2 metrics collection completed successfully', {
      date: currentDate,
      instances_processed: includedInstanceIds.length,
      instances_excluded: excludedInstanceIds.length,
      instances_skipped: skippedInstances,
      metrics_inserted: insertResult.inserted,
      metrics_updated: insertResult.updated,
      total_time_ms: totalTime
    });

    return {
      success: true,
      date: currentDate,
      instances_processed: includedInstanceIds.length,
      instances_excluded: excludedInstanceIds.length,
      instances_skipped: skippedInstances,
      metrics_inserted: insertResult.inserted,
      metrics_updated: insertResult.updated,
      total_time_ms: totalTime
    };

  } catch (error) {
    logger.error('Overnight EC2 metrics collection failed', { error: error.message });
    throw error;
  }
}

module.exports = {
  collectHourlyEC2Metrics,
  collectOvernightEC2Metrics,
  getHourlyWindow,
  getOvernightPeriod
};
