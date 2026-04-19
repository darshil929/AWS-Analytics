const { pool } = require('../../../config/db');
const logger = require('../../../utils/logger');

async function upsertInstancePricing(data) {
  const query = `
    INSERT INTO pricing_ec2.instance_types (
      instance_type,
      region,
      os,
      price_per_hour,
      vcpus,
      memory_gib,
      updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
    ON CONFLICT (instance_type, region, os)
    DO UPDATE SET
      price_per_hour = EXCLUDED.price_per_hour,
      vcpus = EXCLUDED.vcpus,
      memory_gib = EXCLUDED.memory_gib,
      updated_at = CURRENT_TIMESTAMP;
  `;

  const values = [
    data.instance_type,
    data.region,
    data.os,
    data.price_per_hour,
    data.vcpus || null,
    data.memory_gib || null
  ];

  const client = await pool.connect();
  try {
    await client.query(query, values);
  } catch (error) {
    logger.error(`Failed to upsert instance pricing: ${data.instance_type}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function upsertEBSPricing(data) {
  const query = `
    INSERT INTO pricing_ec2.ebs_volume_types (
      volume_type,
      region,
      price_per_gb_month,
      price_per_iops_month,
      price_per_throughput_month,
      updated_at
    ) VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
    ON CONFLICT (volume_type, region)
    DO UPDATE SET
      price_per_gb_month = CASE WHEN EXCLUDED.price_per_gb_month > 0 THEN EXCLUDED.price_per_gb_month ELSE ebs_volume_types.price_per_gb_month END,
      price_per_iops_month = CASE WHEN EXCLUDED.price_per_iops_month > 0 THEN EXCLUDED.price_per_iops_month ELSE ebs_volume_types.price_per_iops_month END,
      price_per_throughput_month = CASE WHEN EXCLUDED.price_per_throughput_month > 0 THEN EXCLUDED.price_per_throughput_month ELSE ebs_volume_types.price_per_throughput_month END,
      updated_at = CURRENT_TIMESTAMP;
  `;

  const values = [
    data.volume_type,
    data.region,
    data.price_per_gb_month,
    data.price_per_iops_month || 0,
    data.price_per_throughput_month || 0
  ];

  const client = await pool.connect();
  try {
    await client.query(query, values);
  } catch (error) {
    logger.error(`Failed to upsert EBS pricing: ${data.volume_type}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getInstancePrice(instanceType, region, os) {
  const query = `
    SELECT price_per_hour
    FROM pricing_ec2.instance_types
    WHERE instance_type = $1
      AND region = $2
      AND os = $3;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [instanceType, region, os]);
    return result.rows[0] ? parseFloat(result.rows[0].price_per_hour) : null;
  } catch (error) {
    logger.error(`Failed to get instance price: ${instanceType}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function getEBSPrice(volumeType, region) {
  const query = `
    SELECT
      price_per_gb_month,
      price_per_iops_month,
      price_per_throughput_month
    FROM pricing_ec2.ebs_volume_types
    WHERE volume_type = $1
      AND region = $2;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [volumeType, region]);
    if (!result.rows[0]) {
      return null;
    }
    return {
      price_per_gb_month: parseFloat(result.rows[0].price_per_gb_month),
      price_per_iops_month: parseFloat(result.rows[0].price_per_iops_month),
      price_per_throughput_month: parseFloat(result.rows[0].price_per_throughput_month)
    };
  } catch (error) {
    logger.error(`Failed to get EBS price: ${volumeType}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  upsertInstancePricing,
  upsertEBSPricing,
  getInstancePrice,
  getEBSPrice
};
