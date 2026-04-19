const { pool } = require('../../../config/db');
const logger = require('../../../utils/logger');

async function checkTableExists(tableName, schemaName = 'analytics_ec2') {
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

async function createInstanceHourlyMetricsTable() {
  const exists = await checkTableExists('instance_hourly_metrics');
  if (exists) {
    logger.info('instance_hourly_metrics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_ec2.instance_hourly_metrics (
      id SERIAL PRIMARY KEY,
      instance_id VARCHAR(50) NOT NULL,
      instance_name VARCHAR(255) NOT NULL,
      instance_type VARCHAR(50) NOT NULL,
      os VARCHAR(20) DEFAULT 'Linux',
      vcpus INTEGER,
      memory_gib DECIMAL(10,2),
      metric_timestamp VARCHAR(25) NOT NULL,
      avg_cpu_utilization DECIMAL(5,2) DEFAULT 0,
      attached_volumes JSONB,
      approx_cost DECIMAL(10,4) DEFAULT 0.0000,
      actual_status VARCHAR(50),
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_instance_hourly_timestamp UNIQUE(instance_id, metric_timestamp)
    );

    CREATE INDEX IF NOT EXISTS idx_instance_hourly_metrics_timestamp 
    ON analytics_ec2.instance_hourly_metrics(metric_timestamp);

    CREATE INDEX IF NOT EXISTS idx_instance_hourly_metrics_instance_timestamp 
    ON analytics_ec2.instance_hourly_metrics(instance_id, metric_timestamp DESC);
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

async function createInstanceDailyMetricsTable() {
  const exists = await checkTableExists('instance_daily_metrics');
  if (exists) {
    logger.info('instance_daily_metrics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_ec2.instance_daily_metrics (
      id SERIAL PRIMARY KEY,
      instance_id VARCHAR(50) NOT NULL,
      instance_name VARCHAR(255) NOT NULL,
      instance_type VARCHAR(50) NOT NULL,
      os VARCHAR(20) DEFAULT 'Linux',
      vcpus INTEGER,
      memory_gib DECIMAL(10,2),
      date DATE NOT NULL,
      avg_cpu_utilization DECIMAL(5,2) DEFAULT NULL,
      attached_volumes JSONB,
      approx_cost DECIMAL(10,4) DEFAULT 0.0000,
      turned_on_by_aws_console BOOLEAN DEFAULT false,
      turned_off_by_aws_console BOOLEAN DEFAULT false,
      actual_status VARCHAR(50),
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_instance_date UNIQUE(instance_id, date)
    );

    CREATE INDEX IF NOT EXISTS idx_instance_metrics_date 
    ON analytics_ec2.instance_daily_metrics(date);

    CREATE INDEX IF NOT EXISTS idx_instance_metrics_instance_date 
    ON analytics_ec2.instance_daily_metrics(instance_id, date DESC);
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

async function addTurnedOffByConsoleColumn() {
  const client = await pool.connect();
  try {
    const checkColumn = await client.query(`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_schema = 'analytics_ec2' 
        AND table_name = 'instance_daily_metrics' 
        AND column_name = 'turned_off_by_aws_console';
    `);

    if (checkColumn.rows.length === 0) {
      await client.query(`
        ALTER TABLE analytics_ec2.instance_daily_metrics 
        ADD COLUMN turned_off_by_aws_console BOOLEAN DEFAULT false;
      `);
      logger.info('Added turned_off_by_aws_console column to instance_daily_metrics');
    } else {
      logger.info('turned_off_by_aws_console column already exists');
    }
  } catch (error) {
    logger.error('Failed to add turned_off_by_aws_console column', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createPricingSchema() {
  const client = await pool.connect();
  try {
    const schemaCheck = await client.query(`
      SELECT schema_name 
      FROM information_schema.schemata 
      WHERE schema_name = 'pricing_ec2';
    `);

    if (schemaCheck.rows.length === 0) {
      await client.query('CREATE SCHEMA IF NOT EXISTS pricing_ec2;');
      logger.info('Schema pricing_ec2 created');
    } else {
      logger.info('Schema pricing_ec2 already exists');
    }
  } catch (error) {
    logger.error('Failed to create pricing schema', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createInstanceTypesTable() {
  const exists = await checkTableExists('instance_types', 'pricing_ec2');
  if (exists) {
    logger.info('instance_types table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS pricing_ec2.instance_types (
      instance_type VARCHAR(50) NOT NULL,
      region VARCHAR(50) NOT NULL,
      os VARCHAR(20) NOT NULL,
      price_per_hour DECIMAL(10,4) NOT NULL,
      vcpus INTEGER,
      memory_gib DECIMAL(10,2),
      updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (instance_type, region, os)
    );

    CREATE INDEX IF NOT EXISTS idx_instance_types_region
    ON pricing_ec2.instance_types(region);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('instance_types table created successfully');
  } catch (error) {
    logger.error('Failed to create instance_types table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createEBSVolumeTypesTable() {
  const exists = await checkTableExists('ebs_volume_types', 'pricing_ec2');
  if (exists) {
    logger.info('ebs_volume_types table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS pricing_ec2.ebs_volume_types (
      volume_type VARCHAR(50) NOT NULL,
      region VARCHAR(50) NOT NULL,
      price_per_gb_month DECIMAL(10,6) NOT NULL,
      price_per_iops_month DECIMAL(10,6) DEFAULT 0,
      price_per_throughput_month DECIMAL(10,6) DEFAULT 0,
      updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (volume_type, region)
    );

    CREATE INDEX IF NOT EXISTS idx_ebs_volume_types_region
    ON pricing_ec2.ebs_volume_types(region);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('ebs_volume_types table created successfully');
  } catch (error) {
    logger.error('Failed to create ebs_volume_types table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createAllEC2PricingTables() {
  try {
    await createPricingSchema();
    await createInstanceTypesTable();
    await createEBSVolumeTypesTable();
    logger.info('All EC2 pricing tables created successfully');
  } catch (error) {
    logger.error('Failed to create EC2 pricing tables', { error: error.message });
    throw error;
  }
}

async function createAllEC2AnalyticsTables() {
  const client = await pool.connect();
  try {
    const schemaCheck = await client.query(`
      SELECT schema_name 
      FROM information_schema.schemata 
      WHERE schema_name = 'analytics_ec2';
    `);
    
    if (schemaCheck.rows.length === 0) {
      await client.query('CREATE SCHEMA IF NOT EXISTS analytics_ec2;');
      logger.info('Schema analytics_ec2 created');
    } else {
      logger.info('Schema analytics_ec2 already exists');
    }

    await createInstanceHourlyMetricsTable();
    await createInstanceDailyMetricsTable();
    await addTurnedOffByConsoleColumn();

    logger.info('All EC2 analytics tables created successfully');
  } catch (error) {
    logger.error('Failed to create EC2 analytics tables', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  checkTableExists,
  createInstanceHourlyMetricsTable,
  createInstanceDailyMetricsTable,
  addTurnedOffByConsoleColumn,
  createAllEC2AnalyticsTables,
  createPricingSchema,
  createInstanceTypesTable,
  createEBSVolumeTypesTable,
  createAllEC2PricingTables
};
