const { DateTime } = require('luxon');
const logger = require('../../../utils/logger');
const { pool } = require('../../../config/db');
const {
  checkSnapshotExists,
  getASGsFromSnapshot,
  bulkInsertInstanceMetrics,
  upsertGroupDailyAnalytics
} = require('../db/asgAnalyticsRepository');
const {
  bulkInsertHourlyInstanceMetrics,
  upsertHourlyGroupAnalytics,
  getOvernightHourlyMetrics,
  getASGInstancesInOvernightWindow
} = require('../db/asgHourlyAnalyticsRepository');
const {
  getAllASGInstancesFromAWS
} = require('../../../aws/asgActualState');
const {
  getInstanceActualState,
  batchGetInstanceMetadata,
  batchGetAttachedVolumes,
  getInstanceSpecs
} = require('../../../aws/ec2ActualState');
const { getInstanceMetricsForPeriod } = require('../../../aws/cloudwatch');
const { calculateInstanceCost } = require('../../ec2/utils/calculateInstanceCost');

const REGION = 'ap-south-1';
const PROTECTED_TYPES = ['custom_schedule', '24/7', 'daily_exception'];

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

async function collectHourlyASGMetrics() {
  const collectionStart = Date.now();

  try {
    const { startTime, endTime, metricTimestamp } = getHourlyWindow();

    logger.info('Starting hourly ASG metrics collection', {
      startTime,
      endTime,
      metricTimestamp
    });

    const asgInstanceMap = await getAllASGInstancesFromAWS();
    const asgNames = Object.keys(asgInstanceMap);

    logger.info(`Found ${asgNames.length} ASGs from AWS`);

    if (asgNames.length === 0) {
      logger.info('No ASGs found in AWS');
      return {
        success: true,
        metric_timestamp: metricTimestamp,
        asgs_processed: 0,
        instances_processed: 0,
        total_time_ms: Date.now() - collectionStart
      };
    }

    const allInstanceIds = [];
    for (const asgName of asgNames) {
      for (const inst of asgInstanceMap[asgName]) {
        if (inst.lifecycleState === 'InService') {
          allInstanceIds.push(inst.instanceId);
        }
      }
    }

    if (allInstanceIds.length === 0) {
      logger.info('No InService instances found across all ASGs');
      return {
        success: true,
        metric_timestamp: metricTimestamp,
        asgs_processed: asgNames.length,
        instances_processed: 0,
        total_time_ms: Date.now() - collectionStart
      };
    }

    const metadataMap = await batchGetInstanceMetadata(allInstanceIds);
    const volumesMap = await batchGetAttachedVolumes(allInstanceIds);

    const instanceMetrics = [];

    for (const asgName of asgNames) {
      const asgInstances = asgInstanceMap[asgName].filter(i => i.lifecycleState === 'InService');

      for (const inst of asgInstances) {
        const instanceId = inst.instanceId;

        try {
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
            asg_name: asgName,
            metric_timestamp: metricTimestamp,
            avg_cpu_utilization: cpu,
            attached_volumes: attachedVolumes,
            approx_cost: costResult.total_cost,
            actual_status: actualStatus
          });
        } catch (error) {
          logger.error(`Failed to collect hourly metrics for ASG instance: ${instanceId}`, {
            error: error.message,
            asg_name: asgName
          });
        }
      }
    }

    const insertResult = await bulkInsertHourlyInstanceMetrics(instanceMetrics);

    for (const asgName of asgNames) {
      const asgInstanceMetrics = instanceMetrics.filter(m => m.asg_name === asgName);
      const runningMetrics = asgInstanceMetrics.filter(m => m.actual_status === 'running');

      const totalInstances = asgInstanceMetrics.length;
      const runningInstances = runningMetrics.length;
      const avgCpu = runningInstances > 0
        ? parseFloat((runningMetrics.reduce((s, m) => s + (parseFloat(m.avg_cpu_utilization) || 0), 0) / runningInstances).toFixed(2))
        : 0;
      const totalCost = parseFloat(asgInstanceMetrics.reduce((s, m) => s + (parseFloat(m.approx_cost) || 0), 0).toFixed(4));

      try {
        await upsertHourlyGroupAnalytics(asgName, metricTimestamp, {
          total_instances: totalInstances,
          running_instances: runningInstances,
          avg_cpu_utilization: avgCpu,
          total_cost: totalCost
        });
      } catch (error) {
        logger.error(`Failed to upsert hourly group analytics for ASG: ${asgName}`, { error: error.message });
      }
    }

    const totalTime = Date.now() - collectionStart;
    logger.info('Hourly ASG metrics collection completed successfully', {
      metric_timestamp: metricTimestamp,
      asgs_processed: asgNames.length,
      instances_processed: instanceMetrics.length,
      metrics_inserted: insertResult.inserted,
      metrics_updated: insertResult.updated,
      total_time_ms: totalTime
    });

    return {
      success: true,
      metric_timestamp: metricTimestamp,
      asgs_processed: asgNames.length,
      instances_processed: instanceMetrics.length,
      metrics_inserted: insertResult.inserted,
      metrics_updated: insertResult.updated,
      total_time_ms: totalTime
    };

  } catch (error) {
    logger.error('Hourly ASG metrics collection failed', { error: error.message });
    throw error;
  }
}

async function collectOvernightASGMetrics() {
  const startTime = Date.now();

  try {
    const currentDate = DateTime.now().setZone('Asia/Kolkata').toFormat('yyyy-MM-dd');
    logger.info('Starting overnight ASG metrics aggregation', { date: currentDate });

    const snapshotExists = await checkSnapshotExists(currentDate);
    if (!snapshotExists) {
      logger.warn(`ASG snapshot does not exist for date: ${currentDate}`);
      return {
        success: false,
        reason: 'snapshot_not_found',
        date: currentDate
      };
    }

    const asgSnapshots = await getASGsFromSnapshot(currentDate);
    logger.info(`Found ${asgSnapshots.length} ASGs in snapshot for date: ${currentDate}`);

    if (asgSnapshots.length === 0) {
      return {
        success: true,
        date: currentDate,
        asgs_processed: 0,
        instances_processed: 0,
        total_time_ms: Date.now() - startTime
      };
    }

    const asgSnapshotMap = {};
    for (const snap of asgSnapshots) {
      asgSnapshotMap[snap.asg_name] = snap;
    }

    const { startTime: overnightStart, endTime: overnightEnd } = getOvernightPeriod(currentDate);
    logger.info('ASG overnight period calculated', {
      startTime: overnightStart,
      endTime: overnightEnd
    });

    const instanceDailyMetrics = [];
    let totalInstancesProcessed = 0;
    let skippedInstances = 0;

    for (const asgName of Object.keys(asgSnapshotMap)) {
      const asgSnapshot = asgSnapshotMap[asgName];
      const isProtected = PROTECTED_TYPES.includes(asgSnapshot.protection_type);

      const instances = await getASGInstancesInOvernightWindow(asgName, overnightStart, overnightEnd);

      if (instances.length === 0) {
        if (isProtected) {
          logger.warn(`No instances found in overnight window for protected ASG: ${asgName}`);
        }
        continue;
      }

      const asgInstanceDailyMetrics = [];

      for (const instance of instances) {
        const instanceId = instance.instance_id;

        try {
          const hourlyData = await getOvernightHourlyMetrics(instanceId, overnightStart, overnightEnd);

          if (hourlyData.length === 0) {
            skippedInstances++;
            continue;
          }

          if (hourlyData.length < 9) {
            logger.warn(`Incomplete hourly data for ASG instance ${instanceId}`, {
              expected: 9,
              found: hourlyData.length,
              asg_name: asgName,
              date: currentDate
            });
          }

          const runningHourlyData = hourlyData.filter(h => h.actual_status === 'running');

          let turnedOnByConsole = false;
          let turnedOffByConsole = false;

          if (!isProtected && runningHourlyData.length > 0) {
            turnedOnByConsole = true;
            logger.info(`ASG instance ran when ASG was not protected: ${instance.instance_name} (asg: ${asgName}, protection_type: ${asgSnapshot.protection_type})`);
          }

          if (isProtected && runningHourlyData.length === 0) {
            turnedOffByConsole = true;
            logger.info(`ASG instance had no running hours when ASG was protected: ${instance.instance_name} (asg: ${asgName}, protection_type: ${asgSnapshot.protection_type})`);
          }

          if (runningHourlyData.length === 0 && !isProtected) {
            skippedInstances++;
            continue;
          }

          const aggregated = runningHourlyData.length > 0
            ? aggregateHourlyMetrics(runningHourlyData)
            : { avg_cpu_utilization: 0, total_cost: 0 };

          const totalCost = parseFloat(hourlyData.reduce((sum, h) => sum + parseFloat(h.approx_cost || 0), 0).toFixed(4));

          const lastHourly = hourlyData[hourlyData.length - 1];
          const actualStatus = lastHourly ? lastHourly.actual_status : 'stopped';

          instanceDailyMetrics.push({
            instance_id: instanceId,
            instance_name: instance.instance_name,
            instance_type: instance.instance_type,
            os: instance.os,
            vcpus: instance.vcpus,
            memory_gib: instance.memory_gib,
            asg_name: asgName,
            date: currentDate,
            avg_cpu_utilization: aggregated.avg_cpu_utilization,
            attached_volumes: lastHourly?.attached_volumes || [],
            approx_cost: totalCost,
            turned_on_by_aws_console: turnedOnByConsole,
            turned_off_by_aws_console: turnedOffByConsole,
            actual_status: actualStatus
          });

          asgInstanceDailyMetrics.push({
            avg_cpu_utilization: aggregated.avg_cpu_utilization,
            approx_cost: totalCost,
            actual_status: actualStatus
          });

          totalInstancesProcessed++;
        } catch (error) {
          logger.error(`Failed to aggregate overnight metrics for ASG instance: ${instanceId}`, {
            error: error.message,
            asg_name: asgName
          });
        }
      }

      const runningInstances = asgInstanceDailyMetrics.filter(m => m.actual_status === 'running');
      const groupAvgCpu = runningInstances.length > 0
        ? parseFloat((runningInstances.reduce((s, m) => s + (parseFloat(m.avg_cpu_utilization) || 0), 0) / runningInstances.length).toFixed(2))
        : null;
      const groupTotalCost = parseFloat(asgInstanceDailyMetrics.reduce((s, m) => s + (parseFloat(m.approx_cost) || 0), 0).toFixed(4));
      const groupTurnedOn = asgInstanceDailyMetrics.some(m => {
        const idx = instanceDailyMetrics.findIndex(d => d.asg_name === asgName && d.avg_cpu_utilization === m.avg_cpu_utilization);
        return idx >= 0 ? instanceDailyMetrics[idx].turned_on_by_aws_console : false;
      });
      const groupTurnedOff = asgInstanceDailyMetrics.some((_, i) => {
        const dm = instanceDailyMetrics.filter(d => d.asg_name === asgName)[i];
        return dm ? dm.turned_off_by_aws_console : false;
      });

      try {
        await upsertGroupDailyAnalytics({
          asg_name: asgName,
          date: currentDate,
          total_instances: asgInstanceDailyMetrics.length,
          running_instances: runningInstances.length,
          avg_cpu_utilization: groupAvgCpu,
          total_cost: groupTotalCost,
          turned_on_by_aws_console: groupTurnedOn,
          turned_off_by_aws_console: groupTurnedOff
        });
      } catch (error) {
        logger.error(`Failed to upsert group daily analytics for ASG: ${asgName}`, { error: error.message });
      }
    }

    const insertResult = await bulkInsertInstanceMetrics(instanceDailyMetrics);

    const totalElapsed = Date.now() - startTime;
    logger.info('Overnight ASG metrics aggregation completed successfully', {
      date: currentDate,
      asgs_processed: asgSnapshots.length,
      instances_processed: totalInstancesProcessed,
      instances_skipped: skippedInstances,
      metrics_inserted: insertResult.inserted,
      metrics_updated: insertResult.updated,
      total_time_ms: totalElapsed
    });

    return {
      success: true,
      date: currentDate,
      asgs_processed: asgSnapshots.length,
      instances_processed: totalInstancesProcessed,
      instances_skipped: skippedInstances,
      metrics_inserted: insertResult.inserted,
      metrics_updated: insertResult.updated,
      total_time_ms: totalElapsed
    };

  } catch (error) {
    logger.error('Overnight ASG metrics aggregation failed', { error: error.message });
    throw error;
  }
}

module.exports = {
  collectHourlyASGMetrics,
  collectOvernightASGMetrics,
  getHourlyWindow,
  getOvernightPeriod
};
