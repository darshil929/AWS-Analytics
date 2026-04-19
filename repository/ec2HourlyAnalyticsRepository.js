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
          INSERT INTO analytics_ec2.instance_hourly_metrics (
            instance_id,
            instance_name,
            instance_type,
            os,
            vcpus,
            memory_gib,
            metric_timestamp,
            avg_cpu_utilization,
            attached_volumes,
            approx_cost,
            actual_status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
          ON CONFLICT (instance_id, metric_timestamp) 
          DO UPDATE SET
            instance_name = EXCLUDED.instance_name,
            instance_type = EXCLUDED.instance_type,
            os = EXCLUDED.os,
            vcpus = EXCLUDED.vcpus,
            memory_gib = EXCLUDED.memory_gib,
            avg_cpu_utilization = EXCLUDED.avg_cpu_utilization,
            attached_volumes = EXCLUDED.attached_volumes,
            approx_cost = EXCLUDED.approx_cost,
            actual_status = EXCLUDED.actual_status
          RETURNING (xmax = 0) AS inserted;
        `;

        const values = [
          metrics.instance_id,
          metrics.instance_name,
          metrics.instance_type,
          metrics.os || 'Linux',
          metrics.vcpus || null,
          metrics.memory_gib || null,
          metrics.metric_timestamp,
          metrics.avg_cpu_utilization || 0,
          JSON.stringify(metrics.attached_volumes || []),
          metrics.approx_cost || 0.0000,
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
        logger.error(`Failed to insert hourly metrics for instance: ${metrics.instance_id}`, { 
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

async function getOvernightHourlyMetrics(instanceId, startTime, endTime) {
  const query = `
    SELECT 
      instance_id,
      instance_name,
      instance_type,
      os,
      vcpus,
      memory_gib,
      metric_timestamp,
      avg_cpu_utilization,
      attached_volumes,
      approx_cost,
      actual_status
    FROM analytics_ec2.instance_hourly_metrics
    WHERE instance_id = $1
      AND metric_timestamp >= $2
      AND metric_timestamp < $3
    ORDER BY metric_timestamp ASC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [instanceId, startTime, endTime]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get overnight hourly metrics', { 
      error: error.message,
      instanceId,
      startTime,
      endTime
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getHourlyMetricsByDate(instanceId, date) {
  const startTimestamp = `${date} 00:00:00`;
  const endTimestamp = `${date} 23:59:59`;

  const query = `
    SELECT 
      m.instance_id,
      m.instance_name,
      m.instance_type,
      m.metric_timestamp,
      m.avg_cpu_utilization,
      m.approx_cost,
      m.actual_status,
      s.vcpu
    FROM analytics_ec2.instance_hourly_metrics m
    LEFT JOIN inventory_ec2.daily_instance_snapshots s
      ON m.instance_id = s.instance_id AND s.snapshot_date = $3::date
    WHERE m.instance_id = $1
      AND m.metric_timestamp >= $2
      AND m.metric_timestamp <= $4
    ORDER BY m.metric_timestamp ASC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [instanceId, startTimestamp, date, endTimestamp]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get hourly metrics by date', { 
      error: error.message,
      instanceId,
      date
    });
    throw error;
  } finally {
    client.release();
  }
}

async function cleanupOldEC2HourlyMetrics() {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 30);
  const year = cutoffDate.getFullYear();
  const month = String(cutoffDate.getMonth() + 1).padStart(2, '0');
  const day = String(cutoffDate.getDate()).padStart(2, '0');
  const cutoffTimestamp = `${year}-${month}-${day} 00:00:00`;
  
  const client = await pool.connect();
  try {
    const result = await client.query(
      'DELETE FROM analytics_ec2.instance_hourly_metrics WHERE metric_timestamp < $1',
      [cutoffTimestamp]
    );
    
    logger.info('Old EC2 hourly metrics cleaned up', { 
      cutoffTimestamp,
      rows_deleted: result.rowCount
    });
    
    return {
      rows_deleted: result.rowCount
    };
  } catch (error) {
    logger.error('Failed to cleanup old EC2 hourly metrics', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  bulkInsertHourlyInstanceMetrics,
  getOvernightHourlyMetrics,
  getHourlyMetricsByDate,
  cleanupOldEC2HourlyMetrics
};
