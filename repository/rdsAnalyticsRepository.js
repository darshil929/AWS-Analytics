const { pool } = require('../../../config/db');
const logger = require('../../../utils/logger');

async function checkSnapshotExists(date) {
  const dateStr = date.replace(/-/g, '_');
  const tableName = `rds_snapshots_${dateStr}`;

  const query = `
    SELECT EXISTS (
      SELECT FROM information_schema.tables 
      WHERE table_schema = 'inventory_rds_uat_snapshots'
      AND table_name = $1
    );
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [tableName]);
    return result.rows[0].exists;
  } catch (error) {
    logger.error(`Failed to check snapshot existence for date: ${date}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getInstancesKeptOnOvernight(date) {
  const dateStr = date.replace(/-/g, '_');
  const tableName = `rds_snapshots_${dateStr}`;

  const query = `
    SELECT 
      db_identifier,
      db_name,
      instance_class,
      engine
    FROM inventory_rds_uat_snapshots.${tableName}
    WHERE db_type = 'instance'
      AND protection_type IN ('always_running', 'daily_exception', 'custom_schedule')
    ORDER BY db_name;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query);
    return result.rows;
  } catch (error) {
    logger.error(`Failed to get instances kept on overnight for date: ${date}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getAuroraClustersKeptOnOvernight(date) {
  const dateStr = date.replace(/-/g, '_');
  const tableName = `rds_snapshots_${dateStr}`;

  const query = `
    SELECT DISTINCT
      cluster_identifier,
      db_name as cluster_name
    FROM inventory_rds_uat_snapshots.${tableName}
    WHERE db_type = 'aurora'
      AND protection_type IN ('always_running', 'daily_exception', 'custom_schedule')
      AND cluster_identifier IS NOT NULL
    ORDER BY db_name;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query);
    return result.rows;
  } catch (error) {
    logger.error(`Failed to get Aurora clusters kept on overnight for date: ${date}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getAuroraInstancesByCluster(date, clusterIdentifier) {
  const dateStr = date.replace(/-/g, '_');
  const tableName = `rds_snapshots_${dateStr}`;

  const query = `
    SELECT 
      db_identifier,
      db_name,
      instance_class
    FROM inventory_rds_uat_snapshots.${tableName}
    WHERE cluster_identifier = $1
      AND db_type = 'aurora'
      AND protection_type IN ('always_running', 'daily_exception', 'custom_schedule')
    ORDER BY db_name;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [clusterIdentifier]);
    return result.rows;
  } catch (error) {
    logger.error(`Failed to get Aurora instances for cluster: ${clusterIdentifier}`, { error: error.message });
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
          INSERT INTO analytics_rds.instance_daily_metrics (
            db_identifier,
            db_name,
            instance_class,
            engine,
            date,
            avg_cpu_utilization,
            avg_connections,
            avg_read_iops,
            avg_write_iops,
            avg_memory_utilization,
            approx_cost,
            io_cost,
            turned_on_by_aws_console,
            turned_off_by_aws_console,
            actual_status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
          ON CONFLICT (db_identifier, date) 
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
            turned_on_by_aws_console = EXCLUDED.turned_on_by_aws_console,
            turned_off_by_aws_console = EXCLUDED.turned_off_by_aws_console,
            actual_status = EXCLUDED.actual_status
          RETURNING (xmax = 0) AS inserted;
        `;

        const values = [
          metrics.db_identifier,
          metrics.db_name,
          metrics.instance_class,
          metrics.engine,
          metrics.date,
          metrics.avg_cpu_utilization || null,
          metrics.avg_connections || null,
          metrics.avg_read_iops || null,
          metrics.avg_write_iops || null,
          metrics.avg_memory_utilization || null,
          metrics.approx_cost || 0.00,
          metrics.io_cost || 0.00,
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
        logger.error(`Failed to insert metrics for instance: ${metrics.db_identifier}`, { 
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

async function bulkInsertAuroraInstanceMetrics(metricsArray) {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');

    let inserted = 0;
    let updated = 0;
    let failed = 0;

    for (const metrics of metricsArray) {
      try {
        const query = `
          INSERT INTO analytics_rds.aurora_instance_daily_metrics (
            db_identifier,
            db_name,
            cluster_identifier,
            cluster_name,
            instance_class,
            date,
            is_running,
            avg_cpu_utilization,
            avg_connections,
            avg_read_iops,
            avg_write_iops,
            avg_memory_utilization,
            approx_cost,
            io_cost,
            turned_on_by_aws_console,
            turned_off_by_aws_console,
            actual_status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
          ON CONFLICT (db_identifier, date) 
          DO UPDATE SET
            db_name = EXCLUDED.db_name,
            cluster_name = EXCLUDED.cluster_name,
            instance_class = EXCLUDED.instance_class,
            is_running = EXCLUDED.is_running,
            avg_cpu_utilization = EXCLUDED.avg_cpu_utilization,
            avg_connections = EXCLUDED.avg_connections,
            avg_read_iops = EXCLUDED.avg_read_iops,
            avg_write_iops = EXCLUDED.avg_write_iops,
            avg_memory_utilization = EXCLUDED.avg_memory_utilization,
            approx_cost = EXCLUDED.approx_cost,
            io_cost = EXCLUDED.io_cost,
            turned_on_by_aws_console = EXCLUDED.turned_on_by_aws_console,
            turned_off_by_aws_console = EXCLUDED.turned_off_by_aws_console,
            actual_status = EXCLUDED.actual_status
          RETURNING (xmax = 0) AS inserted;
        `;

        const values = [
          metrics.db_identifier,
          metrics.db_name,
          metrics.cluster_identifier,
          metrics.cluster_name,
          metrics.instance_class,
          metrics.date,
          metrics.is_running,
          metrics.avg_cpu_utilization || null,
          metrics.avg_connections || null,
          metrics.avg_read_iops || null,
          metrics.avg_write_iops || null,
          metrics.avg_memory_utilization || null,
          metrics.approx_cost || 0.00,
          metrics.io_cost || 0.00,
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
        logger.error(`Failed to insert metrics for Aurora instance: ${metrics.db_identifier}`, { 
          error: error.message 
        });
      }
    }

    await client.query('COMMIT');
    
    logger.info('Bulk insert Aurora instance metrics completed', { inserted, updated, failed });
    return { inserted, updated, failed };
  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Failed to bulk insert Aurora instance metrics', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function upsertClusterAnalytics(clusterIdentifier, clusterName, date, analyticsData) {
  const query = `
    INSERT INTO analytics_rds.cluster_daily_analytics (
      cluster_identifier,
      cluster_name,
      date,
      total_instances,
      instances_kept_running,
      avg_cpu_utilization,
      avg_connections,
      avg_read_iops,
      avg_write_iops,
      avg_memory_utilization,
      approx_cost,
      io_cost
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    ON CONFLICT (cluster_identifier, date) 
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
      io_cost = EXCLUDED.io_cost
    RETURNING *;
  `;

  const values = [
    clusterIdentifier,
    clusterName,
    date,
    analyticsData.total_instances,
    analyticsData.instances_kept_running || 0,
    analyticsData.avg_cpu_utilization || null,
    analyticsData.avg_connections || null,
    analyticsData.avg_read_iops || null,
    analyticsData.avg_write_iops || null,
    analyticsData.avg_memory_utilization || null,
    analyticsData.approx_cost || 0.00,
    analyticsData.io_cost || 0.00
  ];

  const client = await pool.connect();
  try {
    const result = await client.query(query, values);
    return result.rows[0];
  } catch (error) {
    logger.error('Failed to upsert cluster analytics', { 
      error: error.message,
      clusterIdentifier,
      date 
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getInstanceMetricsByDateRange(fromDate, toDate) {
  const query = `
    SELECT 
      idm.db_identifier,
      idm.db_name,
      idm.instance_class,
      idm.engine,
      TO_CHAR(idm.date, 'YYYY-MM-DD') as date,
      idm.avg_cpu_utilization::float as avg_cpu_utilization,
      idm.avg_connections::float as avg_connections,
      idm.avg_read_iops::float as avg_read_iops,
      idm.avg_write_iops::float as avg_write_iops,
      idm.avg_memory_utilization::float as avg_memory_utilization,
      idm.approx_cost::float as approx_cost,
      idm.io_cost::float as io_cost,
      idm.turned_on_by_aws_console,
      idm.turned_off_by_aws_console,
      idm.actual_status,
      ri.vcpu,
      ri.memory_gb::float as memory_gb,
      ri.provisioned_iops
    FROM analytics_rds.instance_daily_metrics idm
    LEFT JOIN inventory_rds_uat.rds_instances ri
      ON idm.db_identifier = ri.db_identifier
    WHERE idm.date >= $1 AND idm.date < $2
    ORDER BY idm.db_name, idm.date DESC;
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

async function getInstanceMetricsHistory(dbIdentifier) {
  const query = `
    SELECT 
      idm.db_identifier,
      idm.db_name,
      idm.instance_class,
      idm.engine,
      TO_CHAR(idm.date, 'YYYY-MM-DD') as date,
      idm.avg_cpu_utilization::float as cpu,
      idm.avg_connections::float as connections,
      idm.avg_read_iops::float as read_iops,
      idm.avg_write_iops::float as write_iops,
      idm.avg_memory_utilization::float as memory_utilization,
      idm.io_cost::float as io_cost,
      idm.turned_on_by_aws_console,
      idm.turned_off_by_aws_console,
      idm.actual_status,
      ri.vcpu,
      ri.memory_gb::float as memory_gb,
      ri.provisioned_iops
    FROM analytics_rds.instance_daily_metrics idm
    LEFT JOIN inventory_rds_uat.rds_instances ri
      ON idm.db_identifier = ri.db_identifier
    WHERE idm.db_identifier = $1
    ORDER BY idm.date DESC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [dbIdentifier]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get instance metrics history', { 
      error: error.message,
      dbIdentifier
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getAuroraClusterAnalyticsSummary(fromDate, toDate) {
  const query = `
    SELECT 
      cda.cluster_identifier,
      cda.cluster_name,
      ri.engine,
      MAX(cda.total_instances) as max_total_instances,
      SUM(cda.approx_cost)::float as total_approx_cost,
      SUM(cda.io_cost)::float as total_io_cost,
      COUNT(CASE WHEN cda.instances_kept_running > 0 THEN 1 END) as active_days,
      AVG(cda.avg_cpu_utilization)::float as avg_cpu_utilization,
      AVG(cda.avg_connections)::float as avg_database_connections,
      AVG(cda.avg_read_iops)::float as avg_read_iops,
      AVG(cda.avg_write_iops)::float as avg_write_iops,
      AVG(cda.avg_memory_utilization)::float as avg_memory_utilization,
      BOOL_OR(aim.turned_on_by_aws_console) as turned_on_by_aws_console,
      ac.total_vcpu,
      ac.total_memory_gb,
      ac.read_iops::float as cluster_read_iops,
      ac.write_iops::float as cluster_write_iops
    FROM analytics_rds.cluster_daily_analytics cda
    LEFT JOIN analytics_rds.aurora_instance_daily_metrics aim
      ON cda.cluster_identifier = aim.cluster_identifier
      AND cda.date = aim.date
    LEFT JOIN inventory_rds_uat.rds_instances ri
      ON cda.cluster_identifier = ri.cluster_identifier
    LEFT JOIN inventory_rds_uat.aurora_clusters ac
      ON cda.cluster_identifier = ac.cluster_identifier
    WHERE cda.date >= $1 AND cda.date < $2
      AND (ri.engine IS NULL OR ri.engine != 'docdb')
    GROUP BY cda.cluster_identifier, cda.cluster_name, ri.engine, ac.total_vcpu, ac.total_memory_gb, ac.read_iops, ac.write_iops
    ORDER BY cda.cluster_name;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [fromDate, toDate]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get Aurora cluster analytics summary', { 
      error: error.message,
      fromDate,
      toDate
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getDocumentDBClusterAnalyticsSummary(fromDate, toDate) {
  const query = `
    SELECT 
      cda.cluster_identifier,
      cda.cluster_name,
      ri.engine,
      MAX(cda.total_instances) as max_total_instances,
      SUM(cda.approx_cost)::float as total_approx_cost,
      SUM(cda.io_cost)::float as total_io_cost,
      COUNT(CASE WHEN cda.instances_kept_running > 0 THEN 1 END) as active_days,
      AVG(cda.avg_cpu_utilization)::float as avg_cpu_utilization,
      AVG(cda.avg_connections)::float as avg_database_connections,
      AVG(cda.avg_read_iops)::float as avg_read_iops,
      AVG(cda.avg_write_iops)::float as avg_write_iops,
      AVG(cda.avg_memory_utilization)::float as avg_memory_utilization,
      BOOL_OR(aim.turned_on_by_aws_console) as turned_on_by_aws_console,
      dc.total_vcpu,
      dc.total_memory_gb,
      dc.read_iops::float as cluster_read_iops,
      dc.write_iops::float as cluster_write_iops
    FROM analytics_rds.cluster_daily_analytics cda
    LEFT JOIN analytics_rds.aurora_instance_daily_metrics aim
      ON cda.cluster_identifier = aim.cluster_identifier
      AND cda.date = aim.date
    LEFT JOIN inventory_rds_uat.rds_instances ri
      ON cda.cluster_identifier = ri.cluster_identifier
    LEFT JOIN inventory_rds_uat.document_db_clusters dc
      ON cda.cluster_identifier = dc.cluster_identifier
    WHERE cda.date >= $1 AND cda.date < $2
      AND ri.engine = 'docdb'
    GROUP BY cda.cluster_identifier, cda.cluster_name, ri.engine, dc.total_vcpu, dc.total_memory_gb, dc.read_iops, dc.write_iops
    ORDER BY cda.cluster_name;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [fromDate, toDate]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get DocumentDB cluster analytics summary', { 
      error: error.message,
      fromDate,
      toDate
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getAuroraInstanceMetricsHistory(dbIdentifier) {
  const query = `
    SELECT 
      TO_CHAR(aim.date, 'YYYY-MM-DD') as date,
      aim.avg_cpu_utilization::float as cpu,
      aim.avg_connections::float as connections,
      aim.avg_read_iops::float as read_iops,
      aim.avg_write_iops::float as write_iops,
      aim.avg_memory_utilization::float as memory_utilization,
      aim.io_cost::float as io_cost,
      aim.turned_on_by_aws_console,
      aim.turned_off_by_aws_console,
      aim.actual_status,
      ri.vcpu,
      ri.memory_gb::float as memory_gb,
      ri.read_iops::float as configured_read_iops,
      ri.write_iops::float as configured_write_iops
    FROM analytics_rds.aurora_instance_daily_metrics aim
    LEFT JOIN inventory_rds_uat.rds_instances ri
      ON aim.db_identifier = ri.db_identifier
    WHERE aim.db_identifier = $1
    ORDER BY aim.date DESC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [dbIdentifier]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get Aurora instance metrics history', { 
      error: error.message,
      dbIdentifier
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getClusterByIdentifier(clusterIdentifier) {
  const query = `
    SELECT 
      cluster_identifier,
      cluster_name
    FROM inventory_rds_uat.aurora_clusters
    WHERE cluster_identifier = $1;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [clusterIdentifier]);
    return result.rows[0] || null;
  } catch (error) {
    logger.error(`Failed to get cluster by identifier: ${clusterIdentifier}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getAuroraClusterMetrics(clusterIdentifier, startDate, endDate) {
  const client = await pool.connect();
  try {
    const clusterQuery = `
      SELECT 
        ri.cluster_identifier,
        ri.engine,
        ri.status,
        ac.total_vcpu,
        ac.total_memory_gb,
        ac.read_iops::float as cluster_read_iops,
        ac.write_iops::float as cluster_write_iops
      FROM inventory_rds_uat.rds_instances ri
      LEFT JOIN inventory_rds_uat.aurora_clusters ac
        ON ri.cluster_identifier = ac.cluster_identifier
      WHERE ri.cluster_identifier = $1 AND ri.db_type = 'aurora'
      LIMIT 1;
    `;

    const clusterResult = await client.query(clusterQuery, [clusterIdentifier]);
    const clusterInfo = clusterResult.rows[0];

    if (!clusterInfo) {
      return null;
    }

    const clusterMetricsQuery = `
      SELECT 
        AVG(avg_cpu_utilization)::float as avg_cpu_utilization,
        AVG(avg_connections)::float as avg_database_connections,
        AVG(avg_read_iops)::float as avg_read_iops,
        AVG(avg_write_iops)::float as avg_write_iops,
        AVG(avg_memory_utilization)::float as avg_memory_utilization,
        SUM(approx_cost)::float as total_cost,
        SUM(io_cost)::float as total_io_cost
      FROM analytics_rds.cluster_daily_analytics
      WHERE cluster_identifier = $1 
        AND date >= $2 
        AND date < $3
    `;

    const clusterMetricsResult = await client.query(clusterMetricsQuery, [clusterIdentifier, startDate, endDate]);

    const metricsQuery = `
      SELECT 
        aim.db_identifier,
        i.instance_class,
        i.role,
        i.status,
        i.vcpu,
        i.memory_gb::float as memory_gb,
        i.read_iops::float as configured_read_iops,
        i.write_iops::float as configured_write_iops,
        AVG(aim.avg_cpu_utilization)::float as avg_cpu_utilization,
        AVG(aim.avg_connections)::float as avg_database_connections,
        AVG(aim.avg_read_iops)::float as avg_read_iops,
        AVG(aim.avg_write_iops)::float as avg_write_iops,
        AVG(aim.avg_memory_utilization)::float as avg_memory_utilization,
        SUM(aim.approx_cost)::float as total_approx_cost,
        SUM(aim.io_cost)::float as total_io_cost,
        COUNT(DISTINCT aim.date) as days_active,
        json_agg(
          json_build_object(
            'date', TO_CHAR(aim.date, 'YYYY-MM-DD'),
            'cpu', aim.avg_cpu_utilization::float,
            'connections', aim.avg_connections::float,
            'read_iops', aim.avg_read_iops::float,
            'write_iops', aim.avg_write_iops::float,
            'memory_utilization', aim.avg_memory_utilization::float,
            'approx_cost', aim.approx_cost::float,
            'io_cost', aim.io_cost::float,
            'turned_on_by_aws_console', aim.turned_on_by_aws_console,
            'turned_off_by_aws_console', aim.turned_off_by_aws_console,
            'actual_status', aim.actual_status
          ) ORDER BY aim.date DESC
        ) as daily_metrics
      FROM analytics_rds.aurora_instance_daily_metrics aim
      JOIN inventory_rds_uat.rds_instances i 
        ON aim.db_identifier = i.db_identifier
      WHERE aim.cluster_identifier = $1 
        AND aim.date >= $2 
        AND aim.date < $3
      GROUP BY aim.db_identifier, i.instance_class, i.role, i.status, i.vcpu, i.memory_gb, i.read_iops, i.write_iops
      ORDER BY i.role DESC, aim.db_identifier;
    `;

    const metricsResult = await client.query(metricsQuery, [clusterIdentifier, startDate, endDate]);

    return {
      cluster_info: {
        cluster_identifier: clusterInfo.cluster_identifier,
        engine: clusterInfo.engine,
        status: clusterInfo.status,
        total_vcpu: clusterInfo.total_vcpu,
        total_memory_gb: clusterInfo.total_memory_gb,
        read_iops: clusterInfo.cluster_read_iops,
        write_iops: clusterInfo.cluster_write_iops
      },
      cluster_avg_metrics: clusterMetricsResult.rows[0] || null,
      instances: metricsResult.rows
    };
  } catch (error) {
    logger.error('Failed to get Aurora cluster metrics', { 
      error: error.message,
      clusterIdentifier,
      startDate,
      endDate
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getRDSAnalyticsSummary(fromDate, toDate) {
  const client = await pool.connect();
  try {
    const auroraQuery = `
      SELECT 
        COUNT(DISTINCT cda.cluster_identifier) as total_clusters,
        AVG(cda.avg_cpu_utilization)::float as avg_cpu,
        AVG(cda.avg_connections)::float as avg_connections,
        AVG(cda.avg_read_iops)::float as avg_read_iops,
        AVG(cda.avg_write_iops)::float as avg_write_iops,
        AVG(cda.avg_memory_utilization)::float as avg_memory_utilization,
        SUM(cda.approx_cost)::float as total_approx_cost,
        SUM(cda.io_cost)::float as total_io_cost
      FROM analytics_rds.cluster_daily_analytics cda
      LEFT JOIN inventory_rds_uat.rds_instances ri
        ON cda.cluster_identifier = ri.cluster_identifier
      WHERE cda.date >= $1 AND cda.date < $2
        AND (ri.engine IS NULL OR ri.engine != 'docdb');
    `;

    const docdbQuery = `
      SELECT 
        COUNT(DISTINCT cda.cluster_identifier) as total_clusters,
        AVG(cda.avg_cpu_utilization)::float as avg_cpu,
        AVG(cda.avg_connections)::float as avg_connections,
        AVG(cda.avg_read_iops)::float as avg_read_iops,
        AVG(cda.avg_write_iops)::float as avg_write_iops,
        AVG(cda.avg_memory_utilization)::float as avg_memory_utilization,
        SUM(cda.approx_cost)::float as total_approx_cost,
        SUM(cda.io_cost)::float as total_io_cost
      FROM analytics_rds.cluster_daily_analytics cda
      LEFT JOIN inventory_rds_uat.rds_instances ri
        ON cda.cluster_identifier = ri.cluster_identifier
      WHERE cda.date >= $1 AND cda.date < $2
        AND ri.engine = 'docdb';
    `;

    const rdsQuery = `
      SELECT 
        COUNT(DISTINCT db_identifier) as total_instances,
        AVG(avg_cpu_utilization)::float as avg_cpu,
        AVG(avg_connections)::float as avg_connections,
        AVG(avg_read_iops)::float as avg_read_iops,
        AVG(avg_write_iops)::float as avg_write_iops,
        AVG(avg_memory_utilization)::float as avg_memory_utilization,
        SUM(approx_cost)::float as total_approx_cost,
        SUM(io_cost)::float as total_io_cost
      FROM analytics_rds.instance_daily_metrics
      WHERE date >= $1 AND date < $2;
    `;

    const auroraResult = await client.query(auroraQuery, [fromDate, toDate]);
    const docdbResult = await client.query(docdbQuery, [fromDate, toDate]);
    const rdsResult = await client.query(rdsQuery, [fromDate, toDate]);

    return {
      aurora: {
        total_clusters: parseInt(auroraResult.rows[0].total_clusters) || 0,
        avg_cpu: parseFloat(auroraResult.rows[0].avg_cpu?.toFixed(2)) || 0,
        avg_connections: parseInt(auroraResult.rows[0].avg_connections) || 0,
        avg_read_iops: parseFloat(auroraResult.rows[0].avg_read_iops?.toFixed(2)) || 0,
        avg_write_iops: parseFloat(auroraResult.rows[0].avg_write_iops?.toFixed(2)) || 0,
        avg_memory_utilization: parseFloat(auroraResult.rows[0].avg_memory_utilization?.toFixed(2)) || 0,
        total_approx_cost: parseFloat(auroraResult.rows[0].total_approx_cost?.toFixed(2)) || 0,
        total_io_cost: parseFloat(auroraResult.rows[0].total_io_cost?.toFixed(2)) || 0
      },
      docdb: {
        total_clusters: parseInt(docdbResult.rows[0].total_clusters) || 0,
        avg_cpu: parseFloat(docdbResult.rows[0].avg_cpu?.toFixed(2)) || 0,
        avg_connections: parseInt(docdbResult.rows[0].avg_connections) || 0,
        avg_read_iops: parseFloat(docdbResult.rows[0].avg_read_iops?.toFixed(2)) || 0,
        avg_write_iops: parseFloat(docdbResult.rows[0].avg_write_iops?.toFixed(2)) || 0,
        avg_memory_utilization: parseFloat(docdbResult.rows[0].avg_memory_utilization?.toFixed(2)) || 0,
        total_approx_cost: parseFloat(docdbResult.rows[0].total_approx_cost?.toFixed(2)) || 0,
        total_io_cost: parseFloat(docdbResult.rows[0].total_io_cost?.toFixed(2)) || 0
      },
      rds: {
        total_instances: parseInt(rdsResult.rows[0].total_instances) || 0,
        avg_cpu: parseFloat(rdsResult.rows[0].avg_cpu?.toFixed(2)) || 0,
        avg_connections: parseInt(rdsResult.rows[0].avg_connections) || 0,
        avg_read_iops: parseFloat(rdsResult.rows[0].avg_read_iops?.toFixed(2)) || 0,
        avg_write_iops: parseFloat(rdsResult.rows[0].avg_write_iops?.toFixed(2)) || 0,
        avg_memory_utilization: parseFloat(rdsResult.rows[0].avg_memory_utilization?.toFixed(2)) || 0,
        total_approx_cost: parseFloat(rdsResult.rows[0].total_approx_cost?.toFixed(2)) || 0,
        total_io_cost: parseFloat(rdsResult.rows[0].total_io_cost?.toFixed(2)) || 0
      }
    };
  } catch (error) {
    logger.error('Failed to get RDS analytics summary', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function cleanupOldRDSAnalyticsData() {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 30);
  const year = cutoffDate.getFullYear();
  const month = String(cutoffDate.getMonth() + 1).padStart(2, '0');
  const day = String(cutoffDate.getDate()).padStart(2, '0');
  const cutoffDateStr = `${year}-${month}-${day}`;
  
  const client = await pool.connect();
  try {
    const clusterResult = await client.query(
      'DELETE FROM analytics_rds.cluster_daily_analytics WHERE date < $1',
      [cutoffDateStr]
    );
    
    const auroraInstanceResult = await client.query(
      'DELETE FROM analytics_rds.aurora_instance_daily_metrics WHERE date < $1',
      [cutoffDateStr]
    );
    
    const instanceResult = await client.query(
      'DELETE FROM analytics_rds.instance_daily_metrics WHERE date < $1',
      [cutoffDateStr]
    );
    
    logger.info('Old RDS analytics data cleaned up', { 
      cutoffDate: cutoffDateStr,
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
    logger.error('Failed to cleanup old RDS analytics data', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getDocumentDBClusterMetrics(clusterIdentifier, startDate, endDate) {
  const client = await pool.connect();
  try {
    const clusterQuery = `
      SELECT 
        ri.cluster_identifier,
        ri.engine,
        ri.status,
        dc.total_vcpu,
        dc.total_memory_gb,
        dc.read_iops::float as cluster_read_iops,
        dc.write_iops::float as cluster_write_iops
      FROM inventory_rds_uat.rds_instances ri
      LEFT JOIN inventory_rds_uat.document_db_clusters dc
        ON ri.cluster_identifier = dc.cluster_identifier
      WHERE ri.cluster_identifier = $1 AND ri.db_type = 'docdb'
      LIMIT 1;
    `;

    const clusterResult = await client.query(clusterQuery, [clusterIdentifier]);
    const clusterInfo = clusterResult.rows[0];

    if (!clusterInfo) {
      return null;
    }

    const clusterMetricsQuery = `
      SELECT 
        AVG(avg_cpu_utilization)::float as avg_cpu_utilization,
        AVG(avg_connections)::float as avg_database_connections,
        AVG(avg_read_iops)::float as avg_read_iops,
        AVG(avg_write_iops)::float as avg_write_iops,
        AVG(avg_memory_utilization)::float as avg_memory_utilization,
        SUM(approx_cost)::float as total_cost,
        SUM(io_cost)::float as total_io_cost
      FROM analytics_rds.cluster_daily_analytics
      WHERE cluster_identifier = $1 
        AND date >= $2 
        AND date < $3
    `;

    const clusterMetricsResult = await client.query(clusterMetricsQuery, [clusterIdentifier, startDate, endDate]);

    const metricsQuery = `
      SELECT 
        aim.db_identifier,
        i.instance_class,
        i.role,
        i.status,
        i.vcpu,
        i.memory_gb::float as memory_gb,
        i.read_iops::float as configured_read_iops,
        i.write_iops::float as configured_write_iops,
        AVG(aim.avg_cpu_utilization)::float as avg_cpu_utilization,
        AVG(aim.avg_connections)::float as avg_database_connections,
        AVG(aim.avg_read_iops)::float as avg_read_iops,
        AVG(aim.avg_write_iops)::float as avg_write_iops,
        AVG(aim.avg_memory_utilization)::float as avg_memory_utilization,
        SUM(aim.approx_cost)::float as total_approx_cost,
        SUM(aim.io_cost)::float as total_io_cost,
        COUNT(DISTINCT aim.date) as days_active,
        json_agg(
          json_build_object(
            'date', TO_CHAR(aim.date, 'YYYY-MM-DD'),
            'cpu', aim.avg_cpu_utilization::float,
            'connections', aim.avg_connections::float,
            'read_iops', aim.avg_read_iops::float,
            'write_iops', aim.avg_write_iops::float,
            'memory_utilization', aim.avg_memory_utilization::float,
            'approx_cost', aim.approx_cost::float,
            'io_cost', aim.io_cost::float,
            'turned_on_by_aws_console', aim.turned_on_by_aws_console,
            'turned_off_by_aws_console', aim.turned_off_by_aws_console,
            'actual_status', aim.actual_status
          ) ORDER BY aim.date DESC
        ) as daily_metrics
      FROM analytics_rds.aurora_instance_daily_metrics aim
      JOIN inventory_rds_uat.rds_instances i 
        ON aim.db_identifier = i.db_identifier
      WHERE aim.cluster_identifier = $1 
        AND aim.date >= $2 
        AND aim.date < $3
      GROUP BY aim.db_identifier, i.instance_class, i.role, i.status, i.vcpu, i.memory_gb, i.read_iops, i.write_iops
      ORDER BY i.role DESC, aim.db_identifier;
    `;

    const metricsResult = await client.query(metricsQuery, [clusterIdentifier, startDate, endDate]);

    return {
      cluster_info: {
        cluster_identifier: clusterInfo.cluster_identifier,
        engine: clusterInfo.engine,
        status: clusterInfo.status,
        total_vcpu: clusterInfo.total_vcpu,
        total_memory_gb: clusterInfo.total_memory_gb,
        read_iops: clusterInfo.cluster_read_iops,
        write_iops: clusterInfo.cluster_write_iops
      },
      cluster_avg_metrics: clusterMetricsResult.rows[0] || null,
      instances: metricsResult.rows
    };
  } catch (error) {
    logger.error('Failed to get DocumentDB cluster metrics', { 
      error: error.message,
      clusterIdentifier,
      startDate,
      endDate
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getDailyInstanceMetrics(dbIdentifier) {
  const query = `
    SELECT 
      TO_CHAR(idm.date, 'YYYY-MM-DD') as date,
      idm.avg_cpu_utilization::float as cpu,
      idm.avg_connections::float as connections,
      idm.avg_read_iops::float as read_iops,
      idm.avg_write_iops::float as write_iops,
      idm.avg_memory_utilization::float as memory_utilization,
      idm.approx_cost::float as cost,
      idm.io_cost::float as io_cost,
      idm.turned_on_by_aws_console,
      idm.turned_off_by_aws_console,
      idm.actual_status,
      ri.vcpu,
      ri.memory_gb::float as memory_gb,
      ri.provisioned_iops
    FROM analytics_rds.instance_daily_metrics idm
    LEFT JOIN inventory_rds_uat.rds_instances ri
      ON idm.db_identifier = ri.db_identifier
    WHERE idm.db_identifier = $1
    ORDER BY idm.date DESC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [dbIdentifier]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get daily instance metrics', { 
      error: error.message,
      dbIdentifier
    });
    throw error;
  } finally {
    client.release();
  }
}

async function getDailyAuroraInstanceMetrics(dbIdentifier) {
  const query = `
    SELECT 
      TO_CHAR(aim.date, 'YYYY-MM-DD') as date,
      aim.avg_cpu_utilization::float as cpu,
      aim.avg_connections::float as connections,
      aim.avg_read_iops::float as read_iops,
      aim.avg_write_iops::float as write_iops,
      aim.avg_memory_utilization::float as memory_utilization,
      aim.approx_cost::float as cost,
      aim.io_cost::float as io_cost,
      aim.turned_on_by_aws_console,
      aim.turned_off_by_aws_console,
      aim.actual_status,
      ri.vcpu,
      ri.memory_gb::float as memory_gb,
      ri.read_iops::float as configured_read_iops,
      ri.write_iops::float as configured_write_iops
    FROM analytics_rds.aurora_instance_daily_metrics aim
    LEFT JOIN inventory_rds_uat.rds_instances ri
      ON aim.db_identifier = ri.db_identifier
    WHERE aim.db_identifier = $1
    ORDER BY aim.date DESC;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [dbIdentifier]);
    return result.rows;
  } catch (error) {
    logger.error('Failed to get daily Aurora instance metrics', { 
      error: error.message,
      dbIdentifier
    });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  checkSnapshotExists,
  getInstancesKeptOnOvernight,
  getAuroraClustersKeptOnOvernight,
  getAuroraInstancesByCluster,
  bulkInsertInstanceMetrics,
  bulkInsertAuroraInstanceMetrics,
  upsertClusterAnalytics,
  getInstanceMetricsByDateRange,
  getInstanceMetricsHistory,
  getAuroraClusterAnalyticsSummary,
  getDocumentDBClusterAnalyticsSummary,
  getAuroraClusterMetrics,
  getDocumentDBClusterMetrics,
  getAuroraInstanceMetricsHistory,
  getClusterByIdentifier,
  getRDSAnalyticsSummary,
  cleanupOldRDSAnalyticsData,
  getDailyInstanceMetrics,
  getDailyAuroraInstanceMetrics
};