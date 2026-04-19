const { pool } = require('../../../config/db');
const logger = require('../../../utils/logger');

async function checkSnapshotExists(date) {
  const query = `
    SELECT EXISTS (
      SELECT 1 FROM inventory_ec2.daily_instance_snapshots
      WHERE snapshot_date = $1
      LIMIT 1
    );
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [date]);
    return result.rows[0].exists;
  } catch (error) {
    logger.error(`Failed to check snapshot existence for date: ${date}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getInstancesKeptOnOvernight(date) {
  const query = `
    SELECT 
      instance_id,
      instance_name,
      instance_type
    FROM inventory_ec2.daily_instance_snapshots
    WHERE snapshot_date = $1 
      AND protection_type IN ('custom_schedule', '24/7')
    ORDER BY instance_name;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [date]);
    return result.rows;
  } catch (error) {
    logger.error(`Failed to get instances kept on overnight for date: ${date}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function bulkInsertInstanceMetrics(metricsArray) {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');

    let inserted = 0;
    let updated = 0;
    let failed = 0;

    for (const metrics of metricsArray) {
      try {
        const query = `
          INSERT INTO analytics_ec2.instance_daily_metrics (
            instance_id,
            instance_name,
            instance_type,
            os,
            vcpus,
            memory_gib,
            date,
            avg_cpu_utilization,
            attached_volumes,
            approx_cost,
            turned_on_by_aws_console,
            turned_off_by_aws_console,
            actual_status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
          ON CONFLICT (instance_id, date) 
          DO UPDATE SET
            instance_name = EXCLUDED.instance_name,
            instance_type = EXCLUDED.instance_type,
            os = EXCLUDED.os,
            vcpus = EXCLUDED.vcpus,
            memory_gib = EXCLUDED.memory_gib,
            avg_cpu_utilization = EXCLUDED.avg_cpu_utilization,
            attached_volumes = EXCLUDED.attached_volumes,
            approx_cost = EXCLUDED.approx_cost,
            turned_on_by_aws_console = EXCLUDED.turned_on_by_aws_console,
            turned_off_by_aws_console = EXCLUDED.turned_off_by_aws_console,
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
          metrics.date,
          metrics.avg_cpu_utilization || 0,
          JSON.stringify(metrics.attached_volumes || []),
          metrics.approx_cost || 0.0000,
          metrics.turned_on_by_aws_console || false,
          metrics.turned_off_by_aws_console || false,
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
        logger.error(`Failed to insert metrics for instance: ${metrics.instance_id}`, { 
          error: error.message 
        });
      }
    }

    await client.query('COMMIT');
    
    logger.info('Bulk insert instance metrics completed', { inserted, updated, failed });
    return { inserted, updated, failed };
  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Failed to bulk insert instance metrics', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getInstanceMetricsByDateRange(fromDate, toDate) {
  const query = `
    SELECT 
      TO_CHAR(m.date, 'YYYY-MM-DD') as date,
      m.instance_id,
      m.instance_name,
      m.instance_type,
      m.os,
      s.vcpu,
      m.memory_gib,
      m.avg_cpu_utilization,
      m.approx_cost,
      m.turned_on_by_aws_console,
      m.turned_off_by_aws_console,
      m.actual_status
    FROM analytics_ec2.instance_daily_metrics m
    LEFT JOIN inventory_ec2.daily_instance_snapshots s
      ON m.instance_id = s.instance_id AND m.date = s.snapshot_date
    WHERE m.date >= $1 AND m.date <= $2
    ORDER BY m.date DESC, m.instance_name;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [fromDate, toDate]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get instance metrics by date range', { 
      error: error.message,
      fromDate,
      toDate
    });
    throw error;
  } finally {
    client.release();
  }
}

async function cleanupOldEC2AnalyticsData() {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 30);
  const year = cutoffDate.getFullYear();
  const month = String(cutoffDate.getMonth() + 1).padStart(2, '0');
  const day = String(cutoffDate.getDate()).padStart(2, '0');
  const cutoffDateStr = `${year}-${month}-${day}`;
  
  const client = await pool.connect();
  try {
    const result = await client.query(
      'DELETE FROM analytics_ec2.instance_daily_metrics WHERE date < $1',
      [cutoffDateStr]
    );
    
    logger.info('Old EC2 analytics data cleaned up', { 
      cutoffDate: cutoffDateStr,
      rows_deleted: result.rowCount
    });
    
    return {
      rows_deleted: result.rowCount
    };
  } catch (error) {
    logger.error('Failed to cleanup old EC2 analytics data', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getInstanceDailyMetricsHistory(instanceId) {
  const query = `
    SELECT 
      m.instance_id,
      m.instance_name,
      m.instance_type,
      m.os,
      s.vcpu,
      m.memory_gib,
      TO_CHAR(m.date, 'YYYY-MM-DD') as date,
      m.avg_cpu_utilization,
      m.approx_cost,
      m.turned_on_by_aws_console,
      m.turned_off_by_aws_console,
      m.actual_status
    FROM analytics_ec2.instance_daily_metrics m
    LEFT JOIN inventory_ec2.daily_instance_snapshots s
      ON m.instance_id = s.instance_id AND m.date = s.snapshot_date
    WHERE m.instance_id = $1
    ORDER BY m.date DESC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [instanceId]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get instance daily metrics history', { 
      error: error.message,
      instanceId
    });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  checkSnapshotExists,
  getInstancesKeptOnOvernight,
  bulkInsertInstanceMetrics,
  getInstanceMetricsByDateRange,
  cleanupOldEC2AnalyticsData,
  getInstanceDailyMetricsHistory
};
