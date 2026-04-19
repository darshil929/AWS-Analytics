const { pool } = require('../../../config/db');
const logger = require('../../../utils/logger');

async function checkTableExists(tableName, schemaName = 'analytics_asg') {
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

async function createASGDailySnapshotsTable() {
  const exists = await checkTableExists('asg_daily_snapshots', 'public');
  if (exists) {
    logger.info('asg_daily_snapshots table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS asg_daily_snapshots (
      asg_name         VARCHAR(255) NOT NULL,
      snapshot_date    DATE         NOT NULL,
      protection_type  VARCHAR(50),
      desired_capacity INTEGER,
      min_size         INTEGER,
      max_size         INTEGER,
      instance_count   INTEGER,
      PRIMARY KEY (asg_name, snapshot_date)
    );

    CREATE INDEX IF NOT EXISTS idx_asg_daily_snapshots_date
    ON asg_daily_snapshots(snapshot_date);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('asg_daily_snapshots table created successfully');
  } catch (error) {
    logger.error('Failed to create asg_daily_snapshots table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createInstanceHourlyMetricsTable() {
  const exists = await checkTableExists('instance_hourly_metrics');
  if (exists) {
    logger.info('analytics_asg.instance_hourly_metrics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_asg.instance_hourly_metrics (
      id                  SERIAL PRIMARY KEY,
      instance_id         VARCHAR(50)   NOT NULL,
      instance_name       VARCHAR(255)  NOT NULL,
      instance_type       VARCHAR(50)   NOT NULL,
      os                  VARCHAR(20)   DEFAULT 'Linux',
      vcpus               INTEGER,
      memory_gib          DECIMAL(10,2),
      asg_name            VARCHAR(255)  NOT NULL,
      metric_timestamp    VARCHAR(25)   NOT NULL,
      avg_cpu_utilization DECIMAL(5,2)  DEFAULT 0,
      attached_volumes    JSONB,
      approx_cost         DECIMAL(10,4) DEFAULT 0.0000,
      actual_status       VARCHAR(50),
      created_at          TIMESTAMPTZ   DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_asg_instance_hourly_timestamp UNIQUE(instance_id, metric_timestamp)
    );

    CREATE INDEX IF NOT EXISTS idx_asg_instance_hourly_metrics_timestamp
    ON analytics_asg.instance_hourly_metrics(metric_timestamp);

    CREATE INDEX IF NOT EXISTS idx_asg_instance_hourly_metrics_instance_timestamp
    ON analytics_asg.instance_hourly_metrics(instance_id, metric_timestamp DESC);

    CREATE INDEX IF NOT EXISTS idx_asg_instance_hourly_metrics_asg_name
    ON analytics_asg.instance_hourly_metrics(asg_name);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('analytics_asg.instance_hourly_metrics table created successfully');
  } catch (error) {
    logger.error('Failed to create analytics_asg.instance_hourly_metrics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createInstanceDailyMetricsTable() {
  const exists = await checkTableExists('instance_daily_metrics');
  if (exists) {
    logger.info('analytics_asg.instance_daily_metrics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_asg.instance_daily_metrics (
      id                        SERIAL PRIMARY KEY,
      instance_id               VARCHAR(50)   NOT NULL,
      instance_name             VARCHAR(255)  NOT NULL,
      instance_type             VARCHAR(50)   NOT NULL,
      os                        VARCHAR(20)   DEFAULT 'Linux',
      vcpus                     INTEGER,
      memory_gib                DECIMAL(10,2),
      asg_name                  VARCHAR(255)  NOT NULL,
      date                      DATE          NOT NULL,
      avg_cpu_utilization       DECIMAL(5,2)  DEFAULT NULL,
      attached_volumes          JSONB,
      approx_cost               DECIMAL(10,4) DEFAULT 0.0000,
      turned_on_by_aws_console  BOOLEAN       DEFAULT false,
      turned_off_by_aws_console BOOLEAN       DEFAULT false,
      actual_status             VARCHAR(50),
      created_at                TIMESTAMPTZ   DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_asg_instance_date UNIQUE(instance_id, date)
    );

    CREATE INDEX IF NOT EXISTS idx_asg_instance_daily_metrics_date
    ON analytics_asg.instance_daily_metrics(date);

    CREATE INDEX IF NOT EXISTS idx_asg_instance_daily_metrics_instance_date
    ON analytics_asg.instance_daily_metrics(instance_id, date DESC);

    CREATE INDEX IF NOT EXISTS idx_asg_instance_daily_metrics_asg_name
    ON analytics_asg.instance_daily_metrics(asg_name);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('analytics_asg.instance_daily_metrics table created successfully');
  } catch (error) {
    logger.error('Failed to create analytics_asg.instance_daily_metrics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createGroupHourlyAnalyticsTable() {
  const exists = await checkTableExists('group_hourly_analytics');
  if (exists) {
    logger.info('analytics_asg.group_hourly_analytics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_asg.group_hourly_analytics (
      id                  SERIAL PRIMARY KEY,
      asg_name            VARCHAR(255)  NOT NULL,
      metric_timestamp    VARCHAR(25)   NOT NULL,
      total_instances     INTEGER       DEFAULT 0,
      running_instances   INTEGER       DEFAULT 0,
      avg_cpu_utilization DECIMAL(5,2)  DEFAULT 0,
      total_cost          DECIMAL(10,4) DEFAULT 0.0000,
      created_at          TIMESTAMPTZ   DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_asg_group_hourly_timestamp UNIQUE(asg_name, metric_timestamp)
    );

    CREATE INDEX IF NOT EXISTS idx_asg_group_hourly_analytics_timestamp
    ON analytics_asg.group_hourly_analytics(metric_timestamp);

    CREATE INDEX IF NOT EXISTS idx_asg_group_hourly_analytics_asg_timestamp
    ON analytics_asg.group_hourly_analytics(asg_name, metric_timestamp DESC);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('analytics_asg.group_hourly_analytics table created successfully');
  } catch (error) {
    logger.error('Failed to create analytics_asg.group_hourly_analytics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createGroupDailyAnalyticsTable() {
  const exists = await checkTableExists('group_daily_analytics');
  if (exists) {
    logger.info('analytics_asg.group_daily_analytics table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS analytics_asg.group_daily_analytics (
      id                        SERIAL PRIMARY KEY,
      asg_name                  VARCHAR(255)  NOT NULL,
      date                      DATE          NOT NULL,
      total_instances           INTEGER       DEFAULT 0,
      running_instances         INTEGER       DEFAULT 0,
      avg_cpu_utilization       DECIMAL(5,2)  DEFAULT NULL,
      total_cost                DECIMAL(10,4) DEFAULT 0.0000,
      turned_on_by_aws_console  BOOLEAN       DEFAULT false,
      turned_off_by_aws_console BOOLEAN       DEFAULT false,
      created_at                TIMESTAMPTZ   DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_asg_group_date UNIQUE(asg_name, date)
    );

    CREATE INDEX IF NOT EXISTS idx_asg_group_daily_analytics_date
    ON analytics_asg.group_daily_analytics(date);

    CREATE INDEX IF NOT EXISTS idx_asg_group_daily_analytics_asg_date
    ON analytics_asg.group_daily_analytics(asg_name, date DESC);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('analytics_asg.group_daily_analytics table created successfully');
  } catch (error) {
    logger.error('Failed to create analytics_asg.group_daily_analytics table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createAllASGAnalyticsTables() {
  const client = await pool.connect();
  try {
    const schemaCheck = await client.query(`
      SELECT schema_name
      FROM information_schema.schemata
      WHERE schema_name = 'analytics_asg';
    `);

    if (schemaCheck.rows.length === 0) {
      await client.query('CREATE SCHEMA IF NOT EXISTS analytics_asg;');
      logger.info('Schema analytics_asg created');
    } else {
      logger.info('Schema analytics_asg already exists');
    }

    await createASGDailySnapshotsTable();
    await createInstanceHourlyMetricsTable();
    await createInstanceDailyMetricsTable();
    await createGroupHourlyAnalyticsTable();
    await createGroupDailyAnalyticsTable();

    logger.info('All ASG analytics tables created successfully');
  } catch (error) {
    logger.error('Failed to create ASG analytics tables', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  createAllASGAnalyticsTables
};
