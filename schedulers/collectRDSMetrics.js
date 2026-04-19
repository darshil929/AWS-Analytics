const { DateTime } = require('luxon');
const logger = require('../../../utils/logger');
const { pool } = require('../../../config/db');
const {
  checkSnapshotExists,
  bulkInsertInstanceMetrics,
  bulkInsertAuroraInstanceMetrics,
  upsertClusterAnalytics
} = require('../../db/rds/rdsAnalyticsRepository');
const {
  bulkInsertHourlyInstanceMetrics,
  bulkInsertHourlyAuroraInstanceMetrics,
  upsertHourlyClusterAnalytics,
  getOvernightHourlyMetrics,
  getOvernightHourlyAuroraMetrics
} = require('../../db/rds/rdsHourlyAnalyticsRepository');
const { getAllRDSInstancesFromAWS, getRDSInstanceActualState } = require('../../../aws/rdsActualState');
const { getRDSMetricsForPeriod } = require('../../../aws/cloudwatch');
const { calculateRDSCost } = require('../utils/calculateRDSCost');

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
    startTime: startTime.toUTC().toISO(),
    endTime: endTime.toUTC().toISO()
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
    avg_connections: Math.round(avg(hourlyData.map(h => parseInt(h.avg_connections) || 0))),
    avg_read_iops: parseFloat(avg(hourlyData.map(h => parseFloat(h.avg_read_iops) || 0)).toFixed(2)),
    avg_write_iops: parseFloat(avg(hourlyData.map(h => parseFloat(h.avg_write_iops) || 0)).toFixed(2)),
    avg_memory_utilization: parseFloat(avg(hourlyData.map(h => parseFloat(h.avg_memory_utilization) || 0)).toFixed(2)),
    total_cost: parseFloat(sum(hourlyData.map(h => parseFloat(h.approx_cost) || 0)).toFixed(2)),
    total_io_cost: parseFloat(sum(hourlyData.map(h => parseFloat(h.io_cost) || 0)).toFixed(4))
  };
}

async function collectHourlyRDSMetrics() {
  const collectionStart = Date.now();
  
  try {
    const { startTime, endTime, metricTimestamp } = getHourlyWindow();
    
    logger.info('Starting hourly RDS metrics collection', { 
      startTime, 
      endTime,
      metricTimestamp
    });

    const awsInstanceIds = await getAllRDSInstancesFromAWS();
    logger.info(`Found ${awsInstanceIds.length} RDS instances from AWS`);

    if (awsInstanceIds.length === 0) {
      logger.info('No RDS instances found in AWS');
      return {
        success: true,
        metric_timestamp: metricTimestamp,
        instances_processed: 0,
        total_time_ms: Date.now() - collectionStart
      };
    }

    const rdsInstanceMetrics = [];
    const auroraInstanceMetrics = [];
    const clusterMap = {};

    for (const dbIdentifier of awsInstanceIds) {
      const instanceState = await getRDSInstanceActualState(dbIdentifier);
      
      if (!instanceState) {
        logger.warn(`Could not get instance state from AWS: ${dbIdentifier}`);
        continue;
      }

      const actualStatus = instanceState.status === 'available' ? 'available' : 'stopped';

      let memoryGB = null;
      let storageInfo = {
        allocated_storage_gb: 0,
        storage_type: null,
        provisioned_iops: 0
      };

      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const client = await pool.connect();
          try {
            const memQuery = `SELECT memory_gb, allocated_storage_gb, storage_type, provisioned_iops FROM inventory_rds_uat.rds_instances WHERE db_identifier = $1`;
            const memResult = await client.query(memQuery, [dbIdentifier]);
            if (memResult.rows[0]) {
              memoryGB = memResult.rows[0].memory_gb || null;
              storageInfo = {
                allocated_storage_gb: memResult.rows[0].allocated_storage_gb || 0,
                storage_type: memResult.rows[0].storage_type || null,
                provisioned_iops: memResult.rows[0].provisioned_iops || 0
              };
            }
          } finally {
            client.release();
          }
          break;
        } catch (error) {
          if (attempt === 3) {
            logger.warn(`Failed to get instance info after 3 attempts for ${dbIdentifier}`, { error: error.message });
          }
        }
      }

      const metrics = actualStatus === 'available'
        ? await getRDSMetricsForPeriod(dbIdentifier, startTime, endTime)
        : { cpu: 0, connections: 0, read_iops: 0, write_iops: 0, freeable_memory: null };

      let memoryUtilization = null;
      if (actualStatus === 'available' && memoryGB && metrics.freeable_memory !== null) {
        const totalMemoryBytes = memoryGB * 1024 * 1024 * 1024;
        const usedMemoryBytes = totalMemoryBytes - metrics.freeable_memory;
        memoryUtilization = parseFloat(((usedMemoryBytes / totalMemoryBytes) * 100).toFixed(2));
      }

      const costResult = await calculateRDSCost({
        instance_class: instanceState.instance_class,
        engine: instanceState.engine,
        storage_gb: storageInfo?.allocated_storage_gb || 0,
        storage_type: storageInfo?.storage_type || null,
        provisioned_iops: storageInfo?.provisioned_iops || 0,
        avg_read_iops: metrics.read_iops || 0,
        avg_write_iops: metrics.write_iops || 0,
        hours_ran: 1,
        is_stopped: actualStatus !== 'available'
      });

      if (instanceState.cluster_identifier) {
        auroraInstanceMetrics.push({
          db_identifier: dbIdentifier,
          db_name: instanceState.db_name,
          cluster_identifier: instanceState.cluster_identifier,
          cluster_name: instanceState.cluster_identifier,
          instance_class: instanceState.instance_class,
          metric_timestamp: metricTimestamp,
          avg_cpu_utilization: metrics.cpu || 0,
          avg_connections: metrics.connections || 0,
          avg_read_iops: metrics.read_iops || 0,
          avg_write_iops: metrics.write_iops || 0,
          avg_memory_utilization: memoryUtilization,
          approx_cost: costResult.total_cost,
          io_cost: costResult.io_cost,
          actual_status: actualStatus
        });

        if (!clusterMap[instanceState.cluster_identifier]) {
          clusterMap[instanceState.cluster_identifier] = {
            cluster_identifier: instanceState.cluster_identifier,
            cluster_name: instanceState.cluster_identifier,
            total_instances: 0,
            instances_kept_running: 0,
            total_cpu: 0,
            total_connections: 0,
            total_read_iops: 0,
            total_write_iops: 0,
            total_memory_utilization: 0,
            total_cost: 0,
            total_io_cost: 0,
            running_count: 0
          };
        }

        clusterMap[instanceState.cluster_identifier].total_instances++;
        clusterMap[instanceState.cluster_identifier].total_cost += costResult.total_cost;
        clusterMap[instanceState.cluster_identifier].total_io_cost += costResult.io_cost;
        
        if (actualStatus === 'available') {
          clusterMap[instanceState.cluster_identifier].instances_kept_running++;
          clusterMap[instanceState.cluster_identifier].total_cpu += metrics.cpu || 0;
          clusterMap[instanceState.cluster_identifier].total_connections += metrics.connections || 0;
          clusterMap[instanceState.cluster_identifier].total_read_iops += metrics.read_iops || 0;
          clusterMap[instanceState.cluster_identifier].total_write_iops += metrics.write_iops || 0;
          clusterMap[instanceState.cluster_identifier].total_memory_utilization += memoryUtilization || 0;
          clusterMap[instanceState.cluster_identifier].running_count++;
        }
      } else {
        rdsInstanceMetrics.push({
          db_identifier: dbIdentifier,
          db_name: instanceState.db_name,
          instance_class: instanceState.instance_class,
          engine: instanceState.engine,
          metric_timestamp: metricTimestamp,
          avg_cpu_utilization: metrics.cpu || 0,
          avg_connections: metrics.connections || 0,
          avg_read_iops: metrics.read_iops || 0,
          avg_write_iops: metrics.write_iops || 0,
          avg_memory_utilization: memoryUtilization,
          approx_cost: costResult.total_cost,
          io_cost: costResult.io_cost,
          actual_status: actualStatus
        });
      }
    }

    let rdsInsertResult = { inserted: 0, updated: 0 };
    let auroraInsertResult = { inserted: 0, updated: 0 };

    if (rdsInstanceMetrics.length > 0) {
      rdsInsertResult = await bulkInsertHourlyInstanceMetrics(rdsInstanceMetrics);
    }

    if (auroraInstanceMetrics.length > 0) {
      auroraInsertResult = await bulkInsertHourlyAuroraInstanceMetrics(auroraInstanceMetrics);
    }

    for (const clusterId in clusterMap) {
      const cluster = clusterMap[clusterId];
      const runningCount = cluster.running_count;
      
      await upsertHourlyClusterAnalytics(
        cluster.cluster_identifier,
        cluster.cluster_name,
        metricTimestamp,
        {
          total_instances: cluster.total_instances,
          instances_kept_running: cluster.instances_kept_running,
          avg_cpu_utilization: runningCount > 0 ? cluster.total_cpu / runningCount : 0,
          avg_connections: runningCount > 0 ? Math.round(cluster.total_connections / runningCount) : 0,
          avg_read_iops: runningCount > 0 ? cluster.total_read_iops / runningCount : 0,
          avg_write_iops: runningCount > 0 ? cluster.total_write_iops / runningCount : 0,
          avg_memory_utilization: runningCount > 0 ? cluster.total_memory_utilization / runningCount : null,
          approx_cost: cluster.total_cost,
          io_cost: cluster.total_io_cost,
          actual_status: 'available'
        }
      );
    }

    const totalTime = Date.now() - collectionStart;
    logger.info('Hourly RDS metrics collection completed successfully', {
      metric_timestamp: metricTimestamp,
      instances_processed: awsInstanceIds.length,
      rds_metrics_inserted: rdsInsertResult.inserted,
      rds_metrics_updated: rdsInsertResult.updated,
      aurora_metrics_inserted: auroraInsertResult.inserted,
      aurora_metrics_updated: auroraInsertResult.updated,
      clusters_updated: Object.keys(clusterMap).length,
      total_time_ms: totalTime
    });

    return {
      success: true,
      metric_timestamp: metricTimestamp,
      instances_processed: awsInstanceIds.length,
      rds_metrics_inserted: rdsInsertResult.inserted,
      rds_metrics_updated: rdsInsertResult.updated,
      aurora_metrics_inserted: auroraInsertResult.inserted,
      aurora_metrics_updated: auroraInsertResult.updated,
      clusters_updated: Object.keys(clusterMap).length,
      total_time_ms: totalTime
    };

  } catch (error) {
    logger.error('Hourly RDS metrics collection failed', { error: error.message });
    throw error;
  }
}

async function collectOvernightRDSMetrics() {
  const startTime = Date.now();
  
  try {
    const currentDate = DateTime.now().setZone('Asia/Kolkata').toFormat('yyyy-MM-dd');
    logger.info('Starting overnight RDS metrics collection', { date: currentDate });

    const snapshotExists = await checkSnapshotExists(currentDate);
    if (!snapshotExists) {
      logger.warn(`RDS snapshot does not exist for date: ${currentDate}`);
      return { 
        success: false, 
        reason: 'snapshot_not_found', 
        date: currentDate 
      };
    }

    const awsInstanceIds = await getAllRDSInstancesFromAWS();
    logger.info(`Found ${awsInstanceIds.length} RDS instances from AWS`);

    if (awsInstanceIds.length === 0) {
      logger.info('No RDS instances found in AWS');
      return {
        success: true,
        date: currentDate,
        instances_processed: 0,
        total_time_ms: Date.now() - startTime
      };
    }

    const { startTime: overnightStart, endTime: overnightEnd } = getOvernightPeriod(currentDate);
    logger.info('RDS overnight period calculated', { 
      startTime: overnightStart, 
      endTime: overnightEnd 
    });

    const rdsInstanceMetrics = [];
    const auroraInstanceMetrics = [];
    const clusterMap = {};
    let skippedInstances = 0;

    for (const dbIdentifier of awsInstanceIds) {
      const instanceState = await getRDSInstanceActualState(dbIdentifier);
      
      if (!instanceState) {
        logger.warn(`Could not get instance state from AWS: ${dbIdentifier}`);
        continue;
      }

      const actualStatus = instanceState.status === 'available' ? 'available' : 'stopped';
      
      const client = await pool.connect();
      let snapshotInstance = null;
      try {
        const dateStr = currentDate.replace(/-/g, '_');
        const snapshotQuery = `
          SELECT db_identifier, db_name, instance_class, engine, protection_type, cluster_identifier
          FROM inventory_rds_uat_snapshots.rds_snapshots_${dateStr}
          WHERE db_identifier = $1;
        `;
        const snapshotResult = await client.query(snapshotQuery, [dbIdentifier]);
        snapshotInstance = snapshotResult.rows[0] || null;
      } finally {
        client.release();
      }

      let turnedOnByConsole = false;
      let turnedOffByConsole = false;
      
      const protectedTypes = ['always_running', 'daily_exception', 'custom_schedule'];
      const hasProtectedSchedule = snapshotInstance && protectedTypes.includes(snapshotInstance.protection_type);

      if (!snapshotInstance) {
        if (actualStatus === 'stopped') {
          continue;
        }
        turnedOnByConsole = true;
        logger.info(`Instance not in snapshot (new instance): ${instanceState.db_name}`);
      } else {
        if (actualStatus === 'stopped' && hasProtectedSchedule) {
          turnedOffByConsole = true;
          logger.info(`Instance turned off by console: ${instanceState.db_name} (protection_type: ${snapshotInstance.protection_type})`);
        }
      }

      if (instanceState.cluster_identifier) {
        const hourlyData = await getOvernightHourlyAuroraMetrics(dbIdentifier, overnightStart, overnightEnd);
        
        if (hourlyData.length < 9) {
          logger.warn(`Incomplete hourly data for Aurora instance ${dbIdentifier}`, {
            expected: 9,
            found: hourlyData.length,
            date: currentDate
          });
        }
        
        const availableHourlyData = hourlyData.filter(h => h.actual_status === 'available');

        if (!turnedOnByConsole && snapshotInstance && !hasProtectedSchedule) {
          const wasRunningAnyHour = hourlyData.some(h => h.actual_status === 'available');
          if (wasRunningAnyHour) {
            turnedOnByConsole = true;
            logger.info(`Instance turned on by console (detected from hourly data): ${instanceState.db_name} (protection_type: ${snapshotInstance.protection_type})`);
          }
        }
        
        if (availableHourlyData && availableHourlyData.length > 0) {
          const aggregated = aggregateHourlyMetrics(availableHourlyData);
          
          auroraInstanceMetrics.push({
            db_identifier: dbIdentifier,
            db_name: instanceState.db_name,
            cluster_identifier: instanceState.cluster_identifier,
            cluster_name: instanceState.cluster_identifier,
            instance_class: instanceState.instance_class,
            date: currentDate,
            is_running: actualStatus === 'available',
            avg_cpu_utilization: aggregated.avg_cpu_utilization,
            avg_connections: aggregated.avg_connections,
            avg_read_iops: aggregated.avg_read_iops,
            avg_write_iops: aggregated.avg_write_iops,
            avg_memory_utilization: aggregated.avg_memory_utilization,
            approx_cost: aggregated.total_cost,
            io_cost: aggregated.total_io_cost,
            turned_on_by_aws_console: turnedOnByConsole,
            turned_off_by_aws_console: turnedOffByConsole,
            actual_status: actualStatus
          });

          if (!clusterMap[instanceState.cluster_identifier]) {
            clusterMap[instanceState.cluster_identifier] = {
              cluster_identifier: instanceState.cluster_identifier,
              cluster_name: instanceState.cluster_identifier,
              date: currentDate,
              total_instances: 0,
              instances_kept_running: 0,
              total_cpu: 0,
              total_connections: 0,
              total_read_iops: 0,
              total_write_iops: 0,
              total_memory_utilization: 0,
              total_cost: 0,
              total_io_cost: 0,
              running_count: 0
            };
          }

          clusterMap[instanceState.cluster_identifier].total_instances++;
          if (actualStatus === 'available') {
            clusterMap[instanceState.cluster_identifier].instances_kept_running++;
            clusterMap[instanceState.cluster_identifier].total_cpu += aggregated.avg_cpu_utilization;
            clusterMap[instanceState.cluster_identifier].total_connections += aggregated.avg_connections;
            clusterMap[instanceState.cluster_identifier].total_read_iops += aggregated.avg_read_iops;
            clusterMap[instanceState.cluster_identifier].total_write_iops += aggregated.avg_write_iops;
            clusterMap[instanceState.cluster_identifier].total_memory_utilization += aggregated.avg_memory_utilization || 0;
            clusterMap[instanceState.cluster_identifier].total_cost += aggregated.total_cost;
            clusterMap[instanceState.cluster_identifier].total_io_cost += aggregated.total_io_cost;
            clusterMap[instanceState.cluster_identifier].running_count++;
          }
        } else {
          logger.info(`No available hours for Aurora instance: ${dbIdentifier}, skipping daily metrics`);
          skippedInstances++;
        }
      } else {
        const hourlyData = await getOvernightHourlyMetrics(dbIdentifier, overnightStart, overnightEnd);
        
        if (hourlyData.length < 9) {
          logger.warn(`Incomplete hourly data for RDS instance ${dbIdentifier}`, {
            expected: 9,
            found: hourlyData.length,
            date: currentDate
          });
        }
        
        const availableHourlyData = hourlyData.filter(h => h.actual_status === 'available');

        if (!turnedOnByConsole && snapshotInstance && !hasProtectedSchedule) {
          const wasRunningAnyHour = hourlyData.some(h => h.actual_status === 'available');
          if (wasRunningAnyHour) {
            turnedOnByConsole = true;
            logger.info(`Instance turned on by console (detected from hourly data): ${instanceState.db_name} (protection_type: ${snapshotInstance.protection_type})`);
          }
        }
        
        if (availableHourlyData && availableHourlyData.length > 0) {
          const aggregated = aggregateHourlyMetrics(availableHourlyData);
          
          rdsInstanceMetrics.push({
            db_identifier: dbIdentifier,
            db_name: instanceState.db_name,
            instance_class: instanceState.instance_class,
            engine: instanceState.engine,
            date: currentDate,
            avg_cpu_utilization: aggregated.avg_cpu_utilization,
            avg_connections: aggregated.avg_connections,
            avg_read_iops: aggregated.avg_read_iops,
            avg_write_iops: aggregated.avg_write_iops,
            avg_memory_utilization: aggregated.avg_memory_utilization,
            approx_cost: aggregated.total_cost,
            io_cost: aggregated.total_io_cost,
            turned_on_by_aws_console: turnedOnByConsole,
            turned_off_by_aws_console: turnedOffByConsole,
            actual_status: actualStatus
          });
        } else {
          logger.info(`No available hours for RDS instance: ${dbIdentifier}, skipping daily metrics`);
          skippedInstances++;
        }
      }
    }

    let rdsInsertResult = { inserted: 0, updated: 0 };
    let auroraInsertResult = { inserted: 0, updated: 0 };

    if (rdsInstanceMetrics.length > 0) {
      rdsInsertResult = await bulkInsertInstanceMetrics(rdsInstanceMetrics);
    }

    if (auroraInstanceMetrics.length > 0) {
      auroraInsertResult = await bulkInsertAuroraInstanceMetrics(auroraInstanceMetrics);
    }

    for (const clusterId in clusterMap) {
      const cluster = clusterMap[clusterId];
      const runningCount = cluster.running_count;
      
      await upsertClusterAnalytics(
        cluster.cluster_identifier,
        cluster.cluster_name,
        cluster.date,
        {
          total_instances: cluster.total_instances,
          instances_kept_running: cluster.instances_kept_running,
          avg_cpu_utilization: runningCount > 0 ? cluster.total_cpu / runningCount : 0,
          avg_connections: runningCount > 0 ? Math.round(cluster.total_connections / runningCount) : 0,
          avg_read_iops: runningCount > 0 ? cluster.total_read_iops / runningCount : 0,
          avg_write_iops: runningCount > 0 ? cluster.total_write_iops / runningCount : 0,
          avg_memory_utilization: runningCount > 0 ? cluster.total_memory_utilization / runningCount : null,
          approx_cost: cluster.total_cost,
          io_cost: cluster.total_io_cost
        }
      );
    }

    const totalTime = Date.now() - startTime;
    logger.info('Overnight RDS metrics collection completed successfully', {
      date: currentDate,
      instances_processed: awsInstanceIds.length,
      instances_skipped: skippedInstances,
      rds_metrics_inserted: rdsInsertResult.inserted,
      rds_metrics_updated: rdsInsertResult.updated,
      aurora_metrics_inserted: auroraInsertResult.inserted,
      aurora_metrics_updated: auroraInsertResult.updated,
      clusters_updated: Object.keys(clusterMap).length,
      total_time_ms: totalTime
    });

    return {
      success: true,
      date: currentDate,
      instances_processed: awsInstanceIds.length,
      instances_skipped: skippedInstances,
      rds_metrics_inserted: rdsInsertResult.inserted,
      rds_metrics_updated: rdsInsertResult.updated,
      aurora_metrics_inserted: auroraInsertResult.inserted,
      aurora_metrics_updated: auroraInsertResult.updated,
      clusters_updated: Object.keys(clusterMap).length,
      total_time_ms: totalTime
    };

  } catch (error) {
    logger.error('Overnight RDS metrics collection failed', { error: error.message });
    throw error;
  }
}

module.exports = {
  collectHourlyRDSMetrics,
  collectOvernightRDSMetrics,
  getHourlyWindow,
  getOvernightPeriod
};
