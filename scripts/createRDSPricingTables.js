const { pool } = require('../../../../config/db');
const logger = require('../../../../utils/logger');

async function checkTableExists(tableName, schemaName = 'pricing_rds') {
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

async function createPricingSchema() {
  const client = await pool.connect();
  try {
    const schemaCheck = await client.query(`
      SELECT schema_name 
      FROM information_schema.schemata 
      WHERE schema_name = 'pricing_rds';
    `);

    if (schemaCheck.rows.length === 0) {
      await client.query('CREATE SCHEMA IF NOT EXISTS pricing_rds;');
      logger.info('Schema pricing_rds created');
    } else {
      logger.info('Schema pricing_rds already exists');
    }
  } catch (error) {
    logger.error('Failed to create pricing schema', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createInstanceTypesTable() {
  const exists = await checkTableExists('instance_types');
  if (exists) {
    logger.info('instance_types table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS pricing_rds.instance_types (
      instance_class VARCHAR(50) NOT NULL,
      engine VARCHAR(50) NOT NULL,
      region VARCHAR(50) NOT NULL,
      deployment_option VARCHAR(20) NOT NULL,
      price_per_hour DECIMAL(10,6) NOT NULL,
      vcpu INTEGER,
      memory_gb DECIMAL(10,2),
      updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (instance_class, engine, region, deployment_option)
    );

    CREATE INDEX IF NOT EXISTS idx_rds_instance_types_region
    ON pricing_rds.instance_types(region);

    CREATE INDEX IF NOT EXISTS idx_rds_instance_types_engine
    ON pricing_rds.instance_types(engine);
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

async function createStorageTypesTable() {
  const exists = await checkTableExists('storage_types');
  if (exists) {
    logger.info('storage_types table already exists, skipping');
    return;
  }

  const query = `
    CREATE TABLE IF NOT EXISTS pricing_rds.storage_types (
      engine_category VARCHAR(20) NOT NULL,
      storage_type VARCHAR(50) NOT NULL,
      region VARCHAR(50) NOT NULL,
      price_per_gb_month DECIMAL(10,6) NOT NULL,
      price_per_iops_month DECIMAL(10,6) DEFAULT 0,
      price_per_io_million DECIMAL(10,6) DEFAULT 0,
      updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (engine_category, storage_type, region)
    );

    CREATE INDEX IF NOT EXISTS idx_rds_storage_types_region
    ON pricing_rds.storage_types(region);

    CREATE INDEX IF NOT EXISTS idx_rds_storage_types_category
    ON pricing_rds.storage_types(engine_category);
  `;

  const client = await pool.connect();
  try {
    await client.query(query);
    logger.info('storage_types table created successfully');
  } catch (error) {
    logger.error('Failed to create storage_types table', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function createAllRDSPricingTables() {
  try {
    await createPricingSchema();
    await createInstanceTypesTable();
    await createStorageTypesTable();
    logger.info('All RDS pricing tables created successfully');
  } catch (error) {
    logger.error('Failed to create RDS pricing tables', { error: error.message });
    throw error;
  }
}

module.exports = {
  checkTableExists,
  createPricingSchema,
  createInstanceTypesTable,
  createStorageTypesTable,
  createAllRDSPricingTables
};
