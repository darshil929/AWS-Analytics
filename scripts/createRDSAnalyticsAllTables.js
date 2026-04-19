const { pool } = require('../../../config/db');
const logger = require('../../../utils/logger');

async function checkTableExists(tableName, schemaName = 'analytics_rds') {
  const query = `
    SELECT EXISTS (
      SELECT FROM information_schema.tables 
      WHERE table_schema = $1
      AND table_name = $2
    );
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [schemaName, tableName]);
    return result.rows[0].exists;
  } catch (error) {
    logger.error(`Failed to check table existence: ${tableName}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createClusterDailyAnalyticsTable() {
  const exists = await checkTableExists('cluster_daily_analytics');
  if (exists) {
    logger.info('cluster_daily_analytics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_rds.cluster_daily_analytics (
      id SERIAL PRIMARY KEY,
      cluster_identifier VARCHAR(255) NOT NULL,
      cluster_name VARCHAR(255) NOT NULL,
      date DATE NOT NULL,
      total_instances INTEGER NOT NULL,
      instances_kept_running INTEGER NOT NULL DEFAULT 0,
      avg_cpu_utilization DECIMAL(5,2) DEFAULT NULL,
      avg_connections INTEGER DEFAULT NULL,
      avg_read_iops DECIMAL(10,2) DEFAULT NULL,
      avg_write_iops DECIMAL(10,2) DEFAULT NULL,
      avg_memory_utilization DECIMAL(5,2) DEFAULT NULL,
      approx_cost DECIMAL(10,2) DEFAULT 0.00,
      io_cost DECIMAL(10,4) DEFAULT 0.0000,
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_cluster_date UNIQUE(cluster_identifier, date)
    );

    CREATE INDEX IF NOT EXISTS idx_cluster_analytics_date 
    ON analytics_rds.cluster_daily_analytics(cluster_identifier, date DESC);

    CREATE INDEX IF NOT EXISTS idx_cluster_analytics_date_range 
    ON analytics_rds.cluster_daily_analytics(date);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('cluster_daily_analytics table created successfully');
  } catch (error) {
    logger.error('Failed to create cluster_daily_analytics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createAuroraInstanceDailyMetricsTable() {
  const exists = await checkTableExists('aurora_instance_daily_metrics');
  if (exists) {
    logger.info('aurora_instance_daily_metrics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_rds.aurora_instance_daily_metrics (
      id SERIAL PRIMARY KEY,
      db_identifier VARCHAR(255) NOT NULL,
      db_name VARCHAR(255) NOT NULL,
      cluster_identifier VARCHAR(255) NOT NULL,
      cluster_name VARCHAR(255) NOT NULL,
      instance_class VARCHAR(50) NOT NULL,
      date DATE NOT NULL,
      is_running BOOLEAN NOT NULL,
      avg_cpu_utilization DECIMAL(5,2) DEFAULT NULL,
      avg_connections INTEGER DEFAULT NULL,
      avg_read_iops DECIMAL(10,2) DEFAULT NULL,
      avg_write_iops DECIMAL(10,2) DEFAULT NULL,
      avg_memory_utilization DECIMAL(5,2) DEFAULT NULL,
      approx_cost DECIMAL(10,2) DEFAULT 0.00,
      io_cost DECIMAL(10,4) DEFAULT 0.0000,
      turned_on_by_aws_console BOOLEAN DEFAULT false,
      turned_off_by_aws_console BOOLEAN DEFAULT false,
      actual_status VARCHAR(50),
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_aurora_instance_date UNIQUE(db_identifier, date)
    );

    CREATE INDEX IF NOT EXISTS idx_aurora_instance_metrics_cluster_date 
    ON analytics_rds.aurora_instance_daily_metrics(cluster_identifier, date DESC);

    CREATE INDEX IF NOT EXISTS idx_aurora_instance_metrics_date 
    ON analytics_rds.aurora_instance_daily_metrics(date);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('aurora_instance_daily_metrics table created successfully');
  } catch (error) {
    logger.error('Failed to create aurora_instance_daily_metrics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createInstanceDailyMetricsTable() {
  const exists = await checkTableExists('instance_daily_metrics');
  if (exists) {
    logger.info('instance_daily_metrics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_rds.instance_daily_metrics (
      id SERIAL PRIMARY KEY,
      db_identifier VARCHAR(255) NOT NULL,
      db_name VARCHAR(255) NOT NULL,
      instance_class VARCHAR(50) NOT NULL,
      engine VARCHAR(50) NOT NULL,
      date DATE NOT NULL,
      avg_cpu_utilization DECIMAL(5,2) DEFAULT NULL,
      avg_connections INTEGER DEFAULT NULL,
      avg_read_iops DECIMAL(10,2) DEFAULT NULL,
      avg_write_iops DECIMAL(10,2) DEFAULT NULL,
      avg_memory_utilization DECIMAL(5,2) DEFAULT NULL,
      approx_cost DECIMAL(10,2) DEFAULT 0.00,
      io_cost DECIMAL(10,4) DEFAULT 0.0000,
      turned_on_by_aws_console BOOLEAN DEFAULT false,
      turned_off_by_aws_console BOOLEAN DEFAULT false,
      actual_status VARCHAR(50),
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_instance_date UNIQUE(db_identifier, date)
    );

    CREATE INDEX IF NOT EXISTS idx_instance_metrics_date 
    ON analytics_rds.instance_daily_metrics(date);

    CREATE INDEX IF NOT EXISTS idx_instance_metrics_instance_date 
    ON analytics_rds.instance_daily_metrics(db_identifier, date DESC);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('instance_daily_metrics table created successfully');
  } catch (error) {
    logger.error('Failed to create instance_daily_metrics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createClusterHourlyAnalyticsTable() {
  const exists = await checkTableExists('cluster_hourly_analytics');
  if (exists) {
    logger.info('cluster_hourly_analytics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_rds.cluster_hourly_analytics (
      id SERIAL PRIMARY KEY,
      cluster_identifier VARCHAR(255) NOT NULL,
      cluster_name VARCHAR(255) NOT NULL,
      metric_timestamp VARCHAR(25) NOT NULL,
      total_instances INTEGER NOT NULL,
      instances_kept_running INTEGER NOT NULL DEFAULT 0,
      avg_cpu_utilization DECIMAL(5,2) DEFAULT NULL,
      avg_connections INTEGER DEFAULT NULL,
      avg_read_iops DECIMAL(10,2) DEFAULT NULL,
      avg_write_iops DECIMAL(10,2) DEFAULT NULL,
      avg_memory_utilization DECIMAL(5,2) DEFAULT NULL,
      approx_cost DECIMAL(10,2) DEFAULT 0.00,
      io_cost DECIMAL(10,4) DEFAULT 0.0000,
      actual_status VARCHAR(50),
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_cluster_hour UNIQUE(cluster_identifier, metric_timestamp)
    );

    CREATE INDEX IF NOT EXISTS idx_cluster_hourly_timestamp 
    ON analytics_rds.cluster_hourly_analytics(metric_timestamp DESC);

    CREATE INDEX IF NOT EXISTS idx_cluster_hourly_cluster 
    ON analytics_rds.cluster_hourly_analytics(cluster_identifier, metric_timestamp DESC);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('cluster_hourly_analytics table created successfully');
  } catch (error) {
    logger.error('Failed to create cluster_hourly_analytics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createAuroraInstanceHourlyMetricsTable() {
  const exists = await checkTableExists('aurora_instance_hourly_metrics');
  if (exists) {
    logger.info('aurora_instance_hourly_metrics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_rds.aurora_instance_hourly_metrics (
      id SERIAL PRIMARY KEY,
      db_identifier VARCHAR(255) NOT NULL,
      db_name VARCHAR(255) NOT NULL,
      cluster_identifier VARCHAR(255) NOT NULL,
      cluster_name VARCHAR(255) NOT NULL,
      instance_class VARCHAR(50) NOT NULL,
      metric_timestamp VARCHAR(25) NOT NULL,
      avg_cpu_utilization DECIMAL(5,2) DEFAULT NULL,
      avg_connections INTEGER DEFAULT NULL,
      avg_read_iops DECIMAL(10,2) DEFAULT NULL,
      avg_write_iops DECIMAL(10,2) DEFAULT NULL,
      avg_memory_utilization DECIMAL(5,2) DEFAULT NULL,
      approx_cost DECIMAL(10,2) DEFAULT 0.00,
      io_cost DECIMAL(10,4) DEFAULT 0.0000,
      actual_status VARCHAR(50),
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_aurora_instance_hour UNIQUE(db_identifier, metric_timestamp)
    );

    CREATE INDEX IF NOT EXISTS idx_aurora_hourly_timestamp 
    ON analytics_rds.aurora_instance_hourly_metrics(metric_timestamp DESC);

    CREATE INDEX IF NOT EXISTS idx_aurora_hourly_instance 
    ON analytics_rds.aurora_instance_hourly_metrics(db_identifier, metric_timestamp DESC);

    CREATE INDEX IF NOT EXISTS idx_aurora_hourly_cluster 
    ON analytics_rds.aurora_instance_hourly_metrics(cluster_identifier, metric_timestamp DESC);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('aurora_instance_hourly_metrics table created successfully');
  } catch (error) {
    logger.error('Failed to create aurora_instance_hourly_metrics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createInstanceHourlyMetricsTable() {
  const exists = await checkTableExists('instance_hourly_metrics');
  if (exists) {
    logger.info('instance_hourly_metrics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_rds.instance_hourly_metrics (
      id SERIAL PRIMARY KEY,
      db_identifier VARCHAR(255) NOT NULL,
      db_name VARCHAR(255) NOT NULL,
      instance_class VARCHAR(50) NOT NULL,
      engine VARCHAR(50) NOT NULL,
      metric_timestamp VARCHAR(25) NOT NULL,
      avg_cpu_utilization DECIMAL(5,2) DEFAULT NULL,
      avg_connections INTEGER DEFAULT NULL,
      avg_read_iops DECIMAL(10,2) DEFAULT NULL,
      avg_write_iops DECIMAL(10,2) DEFAULT NULL,
      avg_memory_utilization DECIMAL(5,2) DEFAULT NULL,
      approx_cost DECIMAL(10,2) DEFAULT 0.00,
      io_cost DECIMAL(10,4) DEFAULT 0.0000,
      actual_status VARCHAR(50),
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_instance_hour UNIQUE(db_identifier, metric_timestamp)
    );

    CREATE INDEX IF NOT EXISTS idx_hourly_metrics_timestamp 
    ON analytics_rds.instance_hourly_metrics(metric_timestamp DESC);

    CREATE INDEX IF NOT EXISTS idx_hourly_metrics_instance 
    ON analytics_rds.instance_hourly_metrics(db_identifier, metric_timestamp DESC);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('instance_hourly_metrics table created successfully');
  } catch (error) {
    logger.error('Failed to create instance_hourly_metrics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createAllRDSAnalyticsTables() {
  const client = await pool.connect();
  try {
    const schemaCheck = await client.query(`
      SELECT schema_name 
      FROM information_schema.schemata 
      WHERE schema_name = 'analytics_rds';
    `);
    
    if (schemaCheck.rows.length === 0) {
      await client.query('CREATE SCHEMA IF NOT EXISTS analytics_rds;');
      logger.info('Schema analytics_rds created');
    } else {
      logger.info('Schema analytics_rds already exists');
    }

    await createClusterDailyAnalyticsTable();
    await createAuroraInstanceDailyMetricsTable();
    await createInstanceDailyMetricsTable();
    await createClusterHourlyAnalyticsTable();
    await createAuroraInstanceHourlyMetricsTable();
    await createInstanceHourlyMetricsTable();

    logger.info('All RDS analytics tables created successfully');
  } catch (error) {
    logger.error('Failed to create RDS analytics tables', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  checkTableExists,
  createClusterDailyAnalyticsTable,
  createAuroraInstanceDailyMetricsTable,
  createInstanceDailyMetricsTable,
  createClusterHourlyAnalyticsTable,
  createAuroraInstanceHourlyMetricsTable,
  createInstanceHourlyMetricsTable,
  createAllRDSAnalyticsTables
};
