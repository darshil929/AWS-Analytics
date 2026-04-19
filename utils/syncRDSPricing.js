const { PricingClient, GetProductsCommand } = require('@aws-sdk/client-pricing');
const { upsertInstancePricing, upsertStoragePricing } = require('../db/pricing/pricingRepository');
const { pool } = require('../../../config/db');
const logger = require('../../../utils/logger');

const pricingClient = new PricingClient({ region: 'us-east-1' });
const REGION = 'ap-south-1';
const REGION_NAME = 'Asia Pacific (Mumbai)';

const ENGINE_MAP = {
  'Aurora MySQL': 'aurora-mysql',
  'Aurora PostgreSQL': 'aurora-postgresql',
  'PostgreSQL': 'postgres',
  'MySQL': 'mysql',
  'MariaDB': 'mariadb',
  'Amazon DocumentDB': 'docdb',
  'Oracle': 'oracle-ee',
  'SQL Server': 'sqlserver-ee'
};

async function getDistinctEnginesFromDB() {
  const query = `
    SELECT DISTINCT engine
    FROM inventory_rds_uat.rds_instances
    WHERE engine IS NOT NULL
    UNION
    SELECT DISTINCT engine
    FROM inventory_rds_uat.aurora_clusters
    WHERE engine IS NOT NULL
    UNION
    SELECT DISTINCT engine
    FROM inventory_rds_uat.document_db_clusters
    WHERE engine IS NOT NULL;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query);
    return result.rows.map(row => row.engine);
  } catch (error) {
    logger.error('Failed to get distinct engines from DB', { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function fetchRDSProducts(filters) {
  const products = [];
  let nextToken = null;

  try {
    do {
      const command = new GetProductsCommand({
        ServiceCode: 'AmazonRDS',
        Filters: filters,
        NextToken: nextToken,
        MaxResults: 100
      });

      const response = await pricingClient.send(command);

      if (response.PriceList) {
        for (const priceItem of response.PriceList) {
          const productData = JSON.parse(priceItem);
          products.push(productData);
        }
      }

      nextToken = response.NextToken;
    } while (nextToken);

    return products;
  } catch (error) {
    logger.error('Failed to fetch RDS products from AWS Pricing API', { error: error.message });
    throw error;
  }
}

function parseMemoryGB(memoryStr) {
  if (!memoryStr) return null;
  const match = String(memoryStr).replace(/,/g, '').match(/([\d.]+)/);
  return match ? parseFloat(match[1]) : null;
}

async function syncRDSPricing() {
  logger.info('Starting RDS pricing sync', { region: REGION });

  const dbEngines = await getDistinctEnginesFromDB();
  logger.info('Distinct engines from DB', { engines: dbEngines });

  let instancePricingCount = 0;
  let storagePricingCount = 0;

  const filters = [
    {
      Type: 'TERM_MATCH',
      Field: 'location',
      Value: REGION_NAME
    },
    {
      Type: 'TERM_MATCH',
      Field: 'deploymentOption',
      Value: 'Single-AZ'
    }
  ];

  const products = await fetchRDSProducts(filters);
  logger.info(`Fetched ${products.length} products from AWS Pricing API`);

  const storageMap = {};

  for (const product of products) {
    const attributes = product.product?.attributes || {};
    const sku = product.product?.sku;

    if (product.product?.productFamily === 'Database Instance') {
      const awsEngineName = attributes.databaseEngine;
      const mappedEngine = ENGINE_MAP[awsEngineName];

      if (!mappedEngine || !dbEngines.includes(mappedEngine)) {
        continue;
      }

      if (!attributes.instanceType) continue;

      const terms = product.terms?.OnDemand;
      if (!terms) continue;

      const termKey = Object.keys(terms)[0];
      const priceDimensions = terms[termKey]?.priceDimensions;
      if (!priceDimensions) continue;

      const dimensionKey = Object.keys(priceDimensions)[0];
      const pricePerUnit = parseFloat(priceDimensions[dimensionKey]?.pricePerUnit?.USD || '0');
      if (pricePerUnit === 0) continue;

      await upsertInstancePricing({
        instance_class: attributes.instanceType,
        engine: mappedEngine,
        region: REGION,
        deployment_option: 'Single-AZ',
        price_per_hour: pricePerUnit,
        vcpu: attributes.vcpu ? parseInt(attributes.vcpu) : null,
        memory_gb: parseMemoryGB(attributes.memory)
      });

      instancePricingCount++;
      continue;
    }

    if (product.product?.productFamily === 'Database Storage' || 
        product.product?.productFamily === 'System Operation') {
      
      const usageType = attributes.usagetype || '';
      const groupDescription = (attributes.groupDescription || '').toLowerCase();

      const terms = product.terms?.OnDemand;
      if (!terms) continue;

      const termKey = Object.keys(terms)[0];
      const priceDimensions = terms[termKey]?.priceDimensions;
      if (!priceDimensions) continue;

      const dimensionKey = Object.keys(priceDimensions)[0];
      const dimension = priceDimensions[dimensionKey];
      const pricePerUnit = parseFloat(dimension?.pricePerUnit?.USD || '0');
      if (pricePerUnit === 0) continue;

      const description = (dimension?.description || '').toLowerCase();

      if (usageType.includes('Aurora:StorageUsage')) {
        if (!storageMap['aurora-storage']) {
          storageMap['aurora-storage'] = {
            engine_category: 'aurora',
            storage_type: 'aurora-storage',
            region: REGION,
            price_per_gb_month: 0,
            price_per_iops_month: 0,
            price_per_io_million: 0
          };
        }
        storageMap['aurora-storage'].price_per_gb_month = pricePerUnit;
      } else if (usageType.includes('Aurora:StorageIOUsage')) {
        if (!storageMap['aurora-storage']) {
          storageMap['aurora-storage'] = {
            engine_category: 'aurora',
            storage_type: 'aurora-storage',
            region: REGION,
            price_per_gb_month: 0,
            price_per_iops_month: 0,
            price_per_io_million: 0
          };
        }
        storageMap['aurora-storage'].price_per_io_million = pricePerUnit;
      } else if (usageType.includes('DocDB-Storage') || groupDescription.includes('documentdb storage')) {
        if (!storageMap['docdb-storage']) {
          storageMap['docdb-storage'] = {
            engine_category: 'docdb',
            storage_type: 'docdb-storage',
            region: REGION,
            price_per_gb_month: 0,
            price_per_iops_month: 0,
            price_per_io_million: 0
          };
        }
        storageMap['docdb-storage'].price_per_gb_month = pricePerUnit;
      } else if (usageType.includes('DocDB-IOs') || groupDescription.includes('documentdb io')) {
        if (!storageMap['docdb-storage']) {
          storageMap['docdb-storage'] = {
            engine_category: 'docdb',
            storage_type: 'docdb-storage',
            region: REGION,
            price_per_gb_month: 0,
            price_per_iops_month: 0,
            price_per_io_million: 0
          };
        }
        storageMap['docdb-storage'].price_per_io_million = pricePerUnit;
      } else if (attributes.volumeType) {
        const volumeType = attributes.volumeType.toLowerCase();
        
        if (!storageMap[volumeType]) {
          storageMap[volumeType] = {
            engine_category: 'rds',
            storage_type: volumeType,
            region: REGION,
            price_per_gb_month: 0,
            price_per_iops_month: 0,
            price_per_io_million: 0
          };
        }

        const isIOPS = description.includes('iops');
        const isThroughput = description.includes('throughput');

        if (isIOPS) {
          storageMap[volumeType].price_per_iops_month = pricePerUnit;
        } else if (isThroughput) {
          continue;
        } else {
          storageMap[volumeType].price_per_gb_month = pricePerUnit;
        }
      }
    }
  }

  for (const storageType of Object.keys(storageMap)) {
    await upsertStoragePricing(storageMap[storageType]);
    storagePricingCount++;
  }

  logger.info('RDS pricing sync completed', {
    region: REGION,
    instance_pricing_rows: instancePricingCount,
    storage_pricing_rows: storagePricingCount
  });

  return {
    instance_pricing_rows: instancePricingCount,
    storage_pricing_rows: storagePricingCount
  };
}

module.exports = {
  syncRDSPricing
};
