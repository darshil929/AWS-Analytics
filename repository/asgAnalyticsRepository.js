const { pool } = require('../../../config/db');
const logger = require('../../../utils/logger');

async function checkSnapshotExists(date) {
  const query = `
    SELECT EXISTS (
      SELECT 1 FROM asg_daily_snapshots
      WHERE snapshot_date = $1
      LIMIT 1
    );
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [date]);
    return result.rows[0].exists;
  } catch (error) {
    logger.error(`Failed to check ASG snapshot existence for date: ${date}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getASGsFromSnapshot(date) {
  const query = `
    SELECT asg_name, protection_type
    FROM asg_daily_snapshots
    WHERE snapshot_date = $1;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [date]);
    return result.rows;
  } catch (error) {
    logger.error(`Failed to get ASGs from snapshot for date: ${date}`, { error: error.message });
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
          INSERT INTO analytics_asg.instance_daily_metrics (
            instance_id,
            instance_name,
            instance_type,
            os,
            vcpus,
            memory_gib,
            asg_name,
            date,
            avg_cpu_utilization,
            attached_volumes,
            approx_cost,
            turned_on_by_aws_console,
            turned_off_by_aws_console,
            actual_status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
          ON CONFLICT (instance_id, date)
          DO UPDATE SET
            instance_name             = EXCLUDED.instance_name,
            instance_type             = EXCLUDED.instance_type,
            os                        = EXCLUDED.os,
            vcpus                     = EXCLUDED.vcpus,
            memory_gib                = EXCLUDED.memory_gib,
            asg_name                  = EXCLUDED.asg_name,
            avg_cpu_utilization       = EXCLUDED.avg_cpu_utilization,
            attached_volumes          = EXCLUDED.attached_volumes,
            approx_cost               = EXCLUDED.approx_cost,
            turned_on_by_aws_console  = EXCLUDED.turned_on_by_aws_console,
            turned_off_by_aws_console = EXCLUDED.turned_off_by_aws_console,
            actual_status             = EXCLUDED.actual_status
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
          metrics.date,
          metrics.avg_cpu_utilization || null,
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
        logger.error(`Failed to insert daily ASG metrics for instance: ${metrics.instance_id}`, {
          error: error.message
        });
      }
    }

    await client.query('COMMIT');

    logger.info('Bulk insert ASG daily instance metrics completed', { inserted, updated, failed });
    return { inserted, updated, failed };
  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Failed to bulk insert ASG daily instance metrics', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function upsertGroupDailyAnalytics(data) {
  const query = `
    INSERT INTO analytics_asg.group_daily_analytics (
      asg_name,
      date,
      total_instances,
      running_instances,
      avg_cpu_utilization,
      total_cost,
      turned_on_by_aws_console,
      turned_off_by_aws_console
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    ON CONFLICT (asg_name, date)
    DO UPDATE SET
      total_instances           = EXCLUDED.total_instances,
      running_instances         = EXCLUDED.running_instances,
      avg_cpu_utilization       = EXCLUDED.avg_cpu_utilization,
      total_cost                = EXCLUDED.total_cost,
      turned_on_by_aws_console  = EXCLUDED.turned_on_by_aws_console,
      turned_off_by_aws_console = EXCLUDED.turned_off_by_aws_console;
  `;

  const client = await pool.connect();
  try {
    await client.query(query, [
      data.asg_name,
      data.date,
      data.total_instances,
      data.running_instances,
      data.avg_cpu_utilization,
      data.total_cost,
      data.turned_on_by_aws_console,
      data.turned_off_by_aws_console
    ]);
  } catch (error) {
    logger.error(`Failed to upsert daily group analytics for ASG: ${data.asg_name}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getGroupAnalyticsByDateRange(fromDate, toDate) {
  const query = `
    SELECT
      gda.asg_name,
      snap.desired_capacity,
      snap.min_size,
      snap.max_size,
      MAX(gda.total_instances)              AS max_total_instances,
      MAX(gda.running_instances)            AS max_running_instances,
      AVG(gda.avg_cpu_utilization)          AS avg_cpu_utilization,
      SUM(gda.total_cost)                   AS total_cost,
      COUNT(DISTINCT gda.date)              AS active_days,
      BOOL_OR(gda.turned_on_by_aws_console) AS turned_on_by_aws_console
    FROM analytics_asg.group_daily_analytics gda
    LEFT JOIN LATERAL (
      SELECT desired_capacity, min_size, max_size
      FROM asg_daily_snapshots
      WHERE asg_name = gda.asg_name
        AND snapshot_date <= $2
      ORDER BY snapshot_date DESC
      LIMIT 1
    ) snap ON true
    WHERE gda.date >= $1 AND gda.date <= $2
    GROUP BY gda.asg_name, snap.desired_capacity, snap.min_size, snap.max_size
    ORDER BY gda.asg_name;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [fromDate, toDate]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get ASG group analytics by date range', {
      error: error.message,
      fromDate,
      toDate
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getGroupMetrics(asgName, fromDate, toDate) {
  const client = await pool.connect();
  try {
    const groupInfoResult = await client.query(
      `SELECT asg_name, desired_capacity, min_size, max_size, instance_count
       FROM asg_daily_snapshots
       WHERE asg_name = $1
       ORDER BY snapshot_date DESC
       LIMIT 1;`,
      [asgName]
    );

    const groupAvgResult = await client.query(
      `SELECT
         AVG(avg_cpu_utilization) AS avg_cpu_utilization,
         SUM(total_cost)          AS total_cost
       FROM analytics_asg.group_daily_analytics
       WHERE asg_name = $1 AND date >= $2 AND date <= $3;`,
      [asgName, fromDate, toDate]
    );

    const instancesResult = await client.query(
      `SELECT
         idm.instance_id,
         idm.instance_name,
         idm.instance_type,
         idm.os,
         idm.vcpus,
         idm.memory_gib,
         AVG(idm.avg_cpu_utilization) AS avg_cpu_utilization,
         COUNT(DISTINCT idm.date)     AS days_active,
         json_agg(
           json_build_object(
             'date',                      TO_CHAR(idm.date, 'YYYY-MM-DD'),
             'avg_cpu_utilization',       idm.avg_cpu_utilization,
             'approx_cost',               idm.approx_cost,
             'actual_status',             idm.actual_status,
             'turned_on_by_aws_console',  idm.turned_on_by_aws_console,
             'turned_off_by_aws_console', idm.turned_off_by_aws_console
           ) ORDER BY idm.date DESC
         ) AS daily_metrics
       FROM analytics_asg.instance_daily_metrics idm
       WHERE idm.asg_name = $1 AND idm.date >= $2 AND idm.date <= $3
       GROUP BY idm.instance_id, idm.instance_name, idm.instance_type, idm.os, idm.vcpus, idm.memory_gib
       ORDER BY idm.instance_name;`,
      [asgName, fromDate, toDate]
    );

    return {
      groupInfo: groupInfoResult.rows[0] || null,
      groupAvgMetrics: groupAvgResult.rows[0] || null,
      instances: instancesResult.rows
    };
  } catch (error) {
    logger.error(`Failed to get ASG group metrics for: ${asgName}`, {
      error: error.message,
      fromDate,
      toDate
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getInstanceDailyMetricsHistory(instanceId) {
  const query = `
    SELECT
      instance_id,
      instance_name,
      instance_type,
      os,
      vcpus,
      memory_gib,
      asg_name,
      TO_CHAR(date, 'YYYY-MM-DD') AS date,
      avg_cpu_utilization,
      approx_cost,
      turned_on_by_aws_console,
      turned_off_by_aws_console,
      actual_status
    FROM analytics_asg.instance_daily_metrics
    WHERE instance_id = $1
    ORDER BY date DESC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [instanceId]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get ASG instance daily metrics history', {
      error: error.message,
      instanceId
    });
    throw error;
  } finally {
    client.release();
  }
}

async function cleanupOldASGAnalyticsData() {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 30);
  const year = cutoffDate.getFullYear();
  const month = String(cutoffDate.getMonth() + 1).padStart(2, '0');
  const day = String(cutoffDate.getDate()).padStart(2, '0');
  const cutoffDateStr = `${year}-${month}-${day}`;

  const client = await pool.connect();
  try {
    const instanceResult = await client.query(
      'DELETE FROM analytics_asg.instance_daily_metrics WHERE date < $1',
      [cutoffDateStr]
    );

    const groupResult = await client.query(
      'DELETE FROM analytics_asg.group_daily_analytics WHERE date < $1',
      [cutoffDateStr]
    );

    logger.info('Old ASG analytics data cleaned up', {
      cutoffDate: cutoffDateStr,
      instance_rows_deleted: instanceResult.rowCount,
      group_rows_deleted: groupResult.rowCount
    });

    return {
      instance_rows_deleted: instanceResult.rowCount,
      group_rows_deleted: groupResult.rowCount
    };
  } catch (error) {
    logger.error('Failed to cleanup old ASG analytics data', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  checkSnapshotExists,
  getASGsFromSnapshot,
  bulkInsertInstanceMetrics,
  upsertGroupDailyAnalytics,
  getGroupAnalyticsByDateRange,
  getGroupMetrics,
  getInstanceDailyMetricsHistory,
  cleanupOldASGAnalyticsData
};
