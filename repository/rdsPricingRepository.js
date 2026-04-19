const { pool } = require('../../../../config/db');
const logger = require('../../../../utils/logger');

async function upsertInstancePricing(data) {
  const query = `
    INSERT INTO pricing_rds.instance_types (
      instance_class,
      engine,
      region,
      deployment_option,
      price_per_hour,
      vcpu,
      memory_gb,
      updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)
    ON CONFLICT (instance_class, engine, region, deployment_option)
    DO UPDATE SET
      price_per_hour = EXCLUDED.price_per_hour,
      vcpu = EXCLUDED.vcpu,
      memory_gb = EXCLUDED.memory_gb,
      updated_at = CURRENT_TIMESTAMP;
  `;

  const values = [
    data.instance_class,
    data.engine,
    data.region,
    data.deployment_option,
    data.price_per_hour,
    data.vcpu || null,
    data.memory_gb || null
  ];

  const client = await pool.connect();
  try {
    await client.query(query, values);
  } catch (error) {
    logger.error(`Failed to upsert instance pricing: ${data.instance_class}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function upsertStoragePricing(data) {
  const query = `
    INSERT INTO pricing_rds.storage_types (
      engine_category,
      storage_type,
      region,
      price_per_gb_month,
      price_per_iops_month,
      price_per_io_million,
      updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
    ON CONFLICT (engine_category, storage_type, region)
    DO UPDATE SET
      price_per_gb_month = CASE 
        WHEN EXCLUDED.price_per_gb_month > 0 THEN EXCLUDED.price_per_gb_month 
        ELSE storage_types.price_per_gb_month 
      END,
      price_per_iops_month = CASE 
        WHEN EXCLUDED.price_per_iops_month > 0 THEN EXCLUDED.price_per_iops_month 
        ELSE storage_types.price_per_iops_month 
      END,
      price_per_io_million = CASE 
        WHEN EXCLUDED.price_per_io_million > 0 THEN EXCLUDED.price_per_io_million 
        ELSE storage_types.price_per_io_million 
      END,
      updated_at = CURRENT_TIMESTAMP;
  `;

  const values = [
    data.engine_category,
    data.storage_type,
    data.region,
    data.price_per_gb_month || 0,
    data.price_per_iops_month || 0,
    data.price_per_io_million || 0
  ];

  const client = await pool.connect();
  try {
    await client.query(query, values);
  } catch (error) {
    logger.error(`Failed to upsert storage pricing: ${data.storage_type}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getInstancePrice(instanceClass, engine, region, deploymentOption) {
  const query = `
    SELECT price_per_hour
    FROM pricing_rds.instance_types
    WHERE instance_class = $1
      AND engine = $2
      AND region = $3
      AND deployment_option = $4;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [instanceClass, engine, region, deploymentOption]);
    return result.rows[0] ? parseFloat(result.rows[0].price_per_hour) : null;
  } catch (error) {
    logger.error(`Failed to get instance price: ${instanceClass}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getStoragePrice(engineCategory, storageType, region) {
  const query = `
    SELECT
      price_per_gb_month,
      price_per_iops_month,
      price_per_io_million
    FROM pricing_rds.storage_types
    WHERE engine_category = $1
      AND storage_type = $2
      AND region = $3;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [engineCategory, storageType, region]);
    if (!result.rows[0]) {
      return null;
    }
    return {
      price_per_gb_month: parseFloat(result.rows[0].price_per_gb_month),
      price_per_iops_month: parseFloat(result.rows[0].price_per_iops_month),
      price_per_io_million: parseFloat(result.rows[0].price_per_io_million)
    };
  } catch (error) {
    logger.error(`Failed to get storage price: ${storageType}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  upsertInstancePricing,
  upsertStoragePricing,
  getInstancePrice,
  getStoragePrice
};
