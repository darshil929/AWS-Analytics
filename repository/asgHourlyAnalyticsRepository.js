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
          INSERT INTO analytics_asg.instance_hourly_metrics (
            instance_id,
            instance_name,
            instance_type,
            os,
            vcpus,
            memory_gib,
            asg_name,
            metric_timestamp,
            avg_cpu_utilization,
            attached_volumes,
            approx_cost,
            actual_status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          ON CONFLICT (instance_id, metric_timestamp)
          DO UPDATE SET
            instance_name       = EXCLUDED.instance_name,
            instance_type       = EXCLUDED.instance_type,
            os                  = EXCLUDED.os,
            vcpus               = EXCLUDED.vcpus,
            memory_gib          = EXCLUDED.memory_gib,
            asg_name            = EXCLUDED.asg_name,
            avg_cpu_utilization = EXCLUDED.avg_cpu_utilization,
            attached_volumes    = EXCLUDED.attached_volumes,
            approx_cost         = EXCLUDED.approx_cost,
            actual_status       = EXCLUDED.actual_status
          RETURNING (xmax = 0) AS inserted;
        `;

        const values = [
          metrics.instance_id,
          metrics.instance_name,
          metrics.instance_type,
          metrics.os || 'Linux',
          metrics.vcpus || null,
          metrics.memory_gib || null,
          metrics.asg_name,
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
        logger.error(`Failed to insert ASG hourly metrics for instance: ${metrics.instance_id}`, {
          error: error.message
        });
      }
    }

    await client.query('COMMIT');

    logger.info('Bulk insert ASG hourly instance metrics completed', { inserted, updated, failed });
    return { inserted, updated, failed };
  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Failed to bulk insert ASG hourly instance metrics', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function upsertHourlyGroupAnalytics(asgName, metricTimestamp, data) {
  const query = `
    INSERT INTO analytics_asg.group_hourly_analytics (
      asg_name,
      metric_timestamp,
      total_instances,
      running_instances,
      avg_cpu_utilization,
      total_cost
    ) VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (asg_name, metric_timestamp)
    DO UPDATE SET
      total_instances     = EXCLUDED.total_instances,
      running_instances   = EXCLUDED.running_instances,
      avg_cpu_utilization = EXCLUDED.avg_cpu_utilization,
      total_cost          = EXCLUDED.total_cost;
  `;

  const client = await pool.connect();
  try {
    await client.query(query, [
      asgName,
      metricTimestamp,
      data.total_instances,
      data.running_instances,
      data.avg_cpu_utilization,
      data.total_cost
    ]);
  } catch (error) {
    logger.error(`Failed to upsert hourly group analytics for ASG: ${asgName}`, { error: error.message });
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
      asg_name,
      metric_timestamp,
      avg_cpu_utilization,
      attached_volumes,
      approx_cost,
      actual_status
    FROM analytics_asg.instance_hourly_metrics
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
    logger.error('Failed to get overnight ASG hourly metrics', {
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
      instance_id,
      instance_name,
      instance_type,
      metric_timestamp,
      avg_cpu_utilization,
      approx_cost,
      actual_status,
      vcpus
    FROM analytics_asg.instance_hourly_metrics
    WHERE instance_id = $1
      AND metric_timestamp >= $2
      AND metric_timestamp <= $3
    ORDER BY metric_timestamp ASC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [instanceId, startTimestamp, endTimestamp]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get ASG hourly metrics by date', {
      error: error.message,
      instanceId,
      date
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getASGInstancesInOvernightWindow(asgName, startTime, endTime) {
  const query = `
    SELECT DISTINCT
      instance_id,
      instance_name,
      instance_type,
      os,
      vcpus,
      memory_gib
    FROM analytics_asg.instance_hourly_metrics
    WHERE asg_name = $1
      AND metric_timestamp >= $2
      AND metric_timestamp < $3;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [asgName, startTime, endTime]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get ASG instances in overnight window', {
      error: error.message,
      asgName,
      startTime,
      endTime
    });
    throw error;
  } finally {
    client.release();
  }
}

async function cleanupOldASGHourlyMetrics() {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 30);
  const year = cutoffDate.getFullYear();
  const month = String(cutoffDate.getMonth() + 1).padStart(2, '0');
  const day = String(cutoffDate.getDate()).padStart(2, '0');
  const cutoffTimestamp = `${year}-${month}-${day} 00:00:00`;

  const client = await pool.connect();
  try {
    const instanceResult = await client.query(
      'DELETE FROM analytics_asg.instance_hourly_metrics WHERE metric_timestamp < $1',
      [cutoffTimestamp]
    );

    const groupResult = await client.query(
      'DELETE FROM analytics_asg.group_hourly_analytics WHERE metric_timestamp < $1',
      [cutoffTimestamp]
    );

    logger.info('Old ASG hourly metrics cleaned up', {
      cutoffTimestamp,
      instance_rows_deleted: instanceResult.rowCount,
      group_rows_deleted: groupResult.rowCount
    });

    return {
      instance_rows_deleted: instanceResult.rowCount,
      group_rows_deleted: groupResult.rowCount
    };
  } catch (error) {
    logger.error('Failed to cleanup old ASG hourly metrics', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  bulkInsertHourlyInstanceMetrics,
  upsertHourlyGroupAnalytics,
  getOvernightHourlyMetrics,
  getASGInstancesInOvernightWindow,
  getHourlyMetricsByDate,
  cleanupOldASGHourlyMetrics
};
