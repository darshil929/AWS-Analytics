const { pool } = require('../../../config/db');
const logger = require('../../../utils/logger');

async function bulkInsertHourlyInstanceMetrics(metricsArray) {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');

    let inserted = 0;
    let updated = 0;
    let failed = 0;

    for (const metrics of metricsArray) {
      try {
        const query = `
          INSERT INTO analytics_rds.instance_hourly_metrics (
            db_identifier,
            db_name,
            instance_class,
            engine,
            metric_timestamp,
            avg_cpu_utilization,
            avg_connections,
            avg_read_iops,
            avg_write_iops,
            avg_memory_utilization,
            approx_cost,
            io_cost,
            actual_status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
          ON CONFLICT (db_identifier, metric_timestamp) 
          DO UPDATE SET
            db_name = EXCLUDED.db_name,
            instance_class = EXCLUDED.instance_class,
            engine = EXCLUDED.engine,
            avg_cpu_utilization = EXCLUDED.avg_cpu_utilization,
            avg_connections = EXCLUDED.avg_connections,
            avg_read_iops = EXCLUDED.avg_read_iops,
            avg_write_iops = EXCLUDED.avg_write_iops,
            avg_memory_utilization = EXCLUDED.avg_memory_utilization,
            approx_cost = EXCLUDED.approx_cost,
            io_cost = EXCLUDED.io_cost,
            actual_status = EXCLUDED.actual_status
          RETURNING (xmax = 0) AS inserted;
        `;

        const values = [
          metrics.db_identifier,
          metrics.db_name,
          metrics.instance_class,
          metrics.engine,
          metrics.metric_timestamp,
          metrics.avg_cpu_utilization || null,
          metrics.avg_connections || null,
          metrics.avg_read_iops || null,
          metrics.avg_write_iops || null,
          metrics.avg_memory_utilization || null,
          metrics.approx_cost || 0.00,
          metrics.io_cost || 0.00,
          metrics.actual_status || null
        ];

        const result = await client.query(query, values);
        
        if (result.rows[0].inserted) {
          inserted++;
        } else {
          updated++;
        }
      } catch (error) {
        failed++;
        logger.error(`Failed to insert hourly metrics for instance: ${metrics.db_identifier}`, { 
          error: error.message 
        });
      }
    }

    await client.query('COMMIT');
    
    logger.info('Bulk insert hourly instance metrics completed', { inserted, updated, failed });
    return { inserted, updated, failed };
  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Failed to bulk insert hourly instance metrics', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function bulkInsertHourlyAuroraInstanceMetrics(metricsArray) {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');

    let inserted = 0;
    let updated = 0;
    let failed = 0;

    for (const metrics of metricsArray) {
      try {
        const query = `
          INSERT INTO analytics_rds.aurora_instance_hourly_metrics (
            db_identifier,
            db_name,
            cluster_identifier,
            cluster_name,
            instance_class,
            metric_timestamp,
            avg_cpu_utilization,
            avg_connections,
            avg_read_iops,
            avg_write_iops,
            avg_memory_utilization,
            approx_cost,
            io_cost,
            actual_status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
          ON CONFLICT (db_identifier, metric_timestamp) 
          DO UPDATE SET
            db_name = EXCLUDED.db_name,
            cluster_name = EXCLUDED.cluster_name,
            instance_class = EXCLUDED.instance_class,
            avg_cpu_utilization = EXCLUDED.avg_cpu_utilization,
            avg_connections = EXCLUDED.avg_connections,
            avg_read_iops = EXCLUDED.avg_read_iops,
            avg_write_iops = EXCLUDED.avg_write_iops,
            avg_memory_utilization = EXCLUDED.avg_memory_utilization,
            approx_cost = EXCLUDED.approx_cost,
            io_cost = EXCLUDED.io_cost,
            actual_status = EXCLUDED.actual_status
          RETURNING (xmax = 0) AS inserted;
        `;

        const values = [
          metrics.db_identifier,
          metrics.db_name,
          metrics.cluster_identifier,
          metrics.cluster_name,
          metrics.instance_class,
          metrics.metric_timestamp,
          metrics.avg_cpu_utilization || null,
          metrics.avg_connections || null,
          metrics.avg_read_iops || null,
          metrics.avg_write_iops || null,
          metrics.avg_memory_utilization || null,
          metrics.approx_cost || 0.00,
          metrics.io_cost || 0.00,
          metrics.actual_status || null
        ];

        const result = await client.query(query, values);
        
        if (result.rows[0].inserted) {
          inserted++;
        } else {
          updated++;
        }
      } catch (error) {
        failed++;
        logger.error(`Failed to insert hourly metrics for Aurora instance: ${metrics.db_identifier}`, { 
          error: error.message 
        });
      }
    }

    await client.query('COMMIT');
    
    logger.info('Bulk insert hourly Aurora instance metrics completed', { inserted, updated, failed });
    return { inserted, updated, failed };
  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Failed to bulk insert hourly Aurora instance metrics', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function upsertHourlyClusterAnalytics(clusterIdentifier, clusterName, metricTimestamp, analyticsData) {
  const query = `
    INSERT INTO analytics_rds.cluster_hourly_analytics (
      cluster_identifier,
      cluster_name,
      metric_timestamp,
      total_instances,
      instances_kept_running,
      avg_cpu_utilization,
      avg_connections,
      avg_read_iops,
      avg_write_iops,
      avg_memory_utilization,
      approx_cost,
      io_cost,
      actual_status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
    ON CONFLICT (cluster_identifier, metric_timestamp) 
    DO UPDATE SET
      cluster_name = EXCLUDED.cluster_name,
      total_instances = EXCLUDED.total_instances,
      instances_kept_running = EXCLUDED.instances_kept_running,
      avg_cpu_utilization = EXCLUDED.avg_cpu_utilization,
      avg_connections = EXCLUDED.avg_connections,
      avg_read_iops = EXCLUDED.avg_read_iops,
      avg_write_iops = EXCLUDED.avg_write_iops,
      avg_memory_utilization = EXCLUDED.avg_memory_utilization,
      approx_cost = EXCLUDED.approx_cost,
      io_cost = EXCLUDED.io_cost,
      actual_status = EXCLUDED.actual_status
    RETURNING *;
  `;

  const values = [
    clusterIdentifier,
    clusterName,
    metricTimestamp,
    analyticsData.total_instances,
    analyticsData.instances_kept_running || 0,
    analyticsData.avg_cpu_utilization || null,
    analyticsData.avg_connections || null,
    analyticsData.avg_read_iops || null,
    analyticsData.avg_write_iops || null,
    analyticsData.avg_memory_utilization || null,
    analyticsData.approx_cost || 0.00,
    analyticsData.io_cost || 0.00,
    analyticsData.actual_status || null
  ];

  const client = await pool.connect();
  try {
    const result = await client.query(query, values);
    return result.rows[0];
  } catch (error) {
    logger.error('Failed to upsert hourly cluster analytics', { 
      error: error.message,
      clusterIdentifier,
      metricTimestamp 
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getOvernightHourlyMetrics(dbIdentifier, startTime, endTime) {
  const query = `
    SELECT 
      metric_timestamp,
      avg_cpu_utilization,
      avg_connections,
      avg_read_iops,
      avg_write_iops,
      avg_memory_utilization,
      approx_cost,
      io_cost,
      actual_status
    FROM analytics_rds.instance_hourly_metrics
    WHERE db_identifier = $1
      AND metric_timestamp >= $2
      AND metric_timestamp < $3
    ORDER BY metric_timestamp ASC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [dbIdentifier, startTime, endTime]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get overnight hourly metrics', { 
      error: error.message,
      dbIdentifier,
      startTime,
      endTime
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getOvernightHourlyAuroraMetrics(dbIdentifier, startTime, endTime) {
  const query = `
    SELECT 
      metric_timestamp,
      avg_cpu_utilization,
      avg_connections,
      avg_read_iops,
      avg_write_iops,
      avg_memory_utilization,
      approx_cost,
      io_cost,
      actual_status
    FROM analytics_rds.aurora_instance_hourly_metrics
    WHERE db_identifier = $1
      AND metric_timestamp >= $2
      AND metric_timestamp < $3
    ORDER BY metric_timestamp ASC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [dbIdentifier, startTime, endTime]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get overnight hourly Aurora metrics', { 
      error: error.message,
      dbIdentifier,
      startTime,
      endTime
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getHourlyInstanceMetrics(dbIdentifier, date) {
  const query = `
    SELECT 
      TO_CHAR(ihm.metric_timestamp AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') as timestamp,
      ihm.avg_cpu_utilization::float as cpu,
      ihm.avg_connections::float as connections,
      ihm.avg_read_iops::float as read_iops,
      ihm.avg_write_iops::float as write_iops,
      ihm.avg_memory_utilization::float as memory_utilization,
      ihm.approx_cost::float as cost,
      ihm.io_cost::float as io_cost,
      ihm.actual_status,
      ri.vcpu,
      ri.memory_gb::float as memory_gb,
      ri.provisioned_iops
    FROM analytics_rds.instance_hourly_metrics ihm
    LEFT JOIN inventory_rds_uat.rds_instances ri
      ON ihm.db_identifier = ri.db_identifier
    WHERE ihm.db_identifier = $1
      AND DATE(ihm.metric_timestamp AT TIME ZONE 'Asia/Kolkata') = $2
    ORDER BY ihm.metric_timestamp ASC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [dbIdentifier, date]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get hourly instance metrics', { 
      error: error.message,
      dbIdentifier,
      date
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getHourlyAuroraInstanceMetrics(dbIdentifier, date) {
  const query = `
    SELECT 
      TO_CHAR(ahm.metric_timestamp AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') as timestamp,
      ahm.avg_cpu_utilization::float as cpu,
      ahm.avg_connections::float as connections,
      ahm.avg_read_iops::float as read_iops,
      ahm.avg_write_iops::float as write_iops,
      ahm.avg_memory_utilization::float as memory_utilization,
      ahm.approx_cost::float as cost,
      ahm.io_cost::float as io_cost,
      ahm.actual_status,
      ri.vcpu,
      ri.memory_gb::float as memory_gb,
      ri.read_iops::float as configured_read_iops,
      ri.write_iops::float as configured_write_iops
    FROM analytics_rds.aurora_instance_hourly_metrics ahm
    LEFT JOIN inventory_rds_uat.rds_instances ri
      ON ahm.db_identifier = ri.db_identifier
    WHERE ahm.db_identifier = $1
      AND DATE(ahm.metric_timestamp AT TIME ZONE 'Asia/Kolkata') = $2
    ORDER BY ahm.metric_timestamp ASC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [dbIdentifier, date]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get hourly Aurora instance metrics', { 
      error: error.message,
      dbIdentifier,
      date
    });
    throw error;
  } finally {
    client.release();
  }
}

async function cleanupOldHourlyMetrics() {
  const { DateTime } = require('luxon');
  const cutoffDateTime = DateTime.now().setZone('Asia/Kolkata').minus({ days: 30 });
  const cutoffDate = cutoffDateTime.toFormat('yyyy-MM-dd HH:mm:ss');
  
  const client = await pool.connect();
  try {
    const clusterResult = await client.query(
      'DELETE FROM analytics_rds.cluster_hourly_analytics WHERE metric_timestamp < $1',
      [cutoffDate]
    );
    
    const auroraInstanceResult = await client.query(
      'DELETE FROM analytics_rds.aurora_instance_hourly_metrics WHERE metric_timestamp < $1',
      [cutoffDate]
    );
    
    const instanceResult = await client.query(
      'DELETE FROM analytics_rds.instance_hourly_metrics WHERE metric_timestamp < $1',
      [cutoffDate]
    );
    
    logger.info('Old RDS hourly analytics data cleaned up', { 
      cutoffDate: cutoffDateTime.toISO(),
      cluster_rows_deleted: clusterResult.rowCount,
      aurora_instance_rows_deleted: auroraInstanceResult.rowCount,
      instance_rows_deleted: instanceResult.rowCount
    });
    
    return {
      cluster_rows_deleted: clusterResult.rowCount,
      aurora_instance_rows_deleted: auroraInstanceResult.rowCount,
      instance_rows_deleted: instanceResult.rowCount
    };
  } catch (error) {
    logger.error('Failed to cleanup old RDS hourly analytics data', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  bulkInsertHourlyInstanceMetrics,
  bulkInsertHourlyAuroraInstanceMetrics,
  upsertHourlyClusterAnalytics,
  getOvernightHourlyMetrics,
  getOvernightHourlyAuroraMetrics,
  getHourlyInstanceMetrics,
  getHourlyAuroraInstanceMetrics,
  cleanupOldHourlyMetrics
};
