const fs = require('fs');
const path = require('path');
const { upsertInstancePricing, upsertEBSPricing } = require('../db/pricingRepository');
const logger = require('../../../../utils/logger');

const REGION = 'ap-south-1';

const INSTANCE_OS_VALUES = ['Linux', 'Windows'];

function parseMemoryGib(memoryStr) {
  if (!memoryStr) return null;
  const match = String(memoryStr).replace(/,/g, '').match(/([\d.]+)/);
  return match ? parseFloat(match[1]) : null;
}

async function fetchPricingData() {
  const filePath = path.join(__dirname, '../../data/index.json');
  
  if (!fs.existsSync(filePath)) {
    logger.error('Pricing data file not found', { path: filePath });
    throw new Error(`File not found: ${filePath}`);
  }
  
  logger.info('Reading pricing data file', { path: filePath });
  
  const fileContent = fs.readFileSync(filePath, 'utf8');
  const data = JSON.parse(fileContent);
  
  logger.info('Pricing data file parsed', { 
    productsCount: Object.keys(data.products || {}).length,
    onDemandTermsCount: Object.keys(data.terms?.OnDemand || {}).length
  });
  
  return {
    products: data.products || {},
    terms: data.terms || {}
  };
}

async function syncEC2Pricing() {
  logger.info('Starting EC2 pricing sync', { region: REGION });

  const { products, terms } = await fetchPricingData();

  const onDemandTerms = terms.OnDemand || {};

  let instancePricingCount = 0;
  const ebsMap = {};
  
  const productFamilyCounts = {};
  let totalProducts = 0;

  for (const sku of Object.keys(products)) {
    const product = products[sku];
    const attributes = product.attributes || {};
    
    totalProducts++;
    productFamilyCounts[product.productFamily] = (productFamilyCounts[product.productFamily] || 0) + 1;

    if (product.productFamily === 'Compute Instance') {
      if (attributes.location !== 'Asia Pacific (Mumbai)') continue;
      const os = attributes.operatingSystem;
      if (!INSTANCE_OS_VALUES.includes(os)) continue;
      if (attributes.tenancy !== 'Shared') continue;
      if (attributes.capacitystatus !== 'Used') continue;
      if (!attributes.instanceType) continue;

      const skuTerms = onDemandTerms[sku];
      if (!skuTerms) continue;

      const termKey = Object.keys(skuTerms)[0];
      const priceDimensions = skuTerms[termKey]?.priceDimensions;
      if (!priceDimensions) continue;

      const dimensionKey = Object.keys(priceDimensions)[0];
      const pricePerUnit = parseFloat(priceDimensions[dimensionKey]?.pricePerUnit?.USD || '0');
      if (pricePerUnit === 0) continue;

      await upsertInstancePricing({
        instance_type: attributes.instanceType,
        region: REGION,
        os: os,
        price_per_hour: pricePerUnit,
        vcpus: attributes.vcpu ? parseInt(attributes.vcpu) : null,
        memory_gib: parseMemoryGib(attributes.memory)
      });

      instancePricingCount++;
      continue;
    }

    if (product.productFamily === 'Storage' || product.productFamily === 'System Operation') {
      if (attributes.location !== 'Asia Pacific (Mumbai)') continue;
      if (!attributes.volumeApiName) continue;

      const skuTerms = onDemandTerms[sku];
      if (!skuTerms) continue;

      const termKey = Object.keys(skuTerms)[0];
      const priceDimensions = skuTerms[termKey]?.priceDimensions;
      if (!priceDimensions) continue;

      const dimensionKey = Object.keys(priceDimensions)[0];
      const dimension = priceDimensions[dimensionKey];
      const pricePerUnit = parseFloat(dimension?.pricePerUnit?.USD || '0');
      if (pricePerUnit === 0) continue;

      const description = (dimension?.description || '').toLowerCase();

      const volumeType = attributes.volumeApiName;
      if (!ebsMap[volumeType]) {
        ebsMap[volumeType] = {
          volume_type: volumeType,
          region: REGION,
          price_per_gb_month: 0,
          price_per_iops_month: 0,
          price_per_throughput_month: 0
        };
      }

      const isIOPS = description.includes('iops');
      const isThroughput = description.includes('throughput');

      if (isIOPS) {
        ebsMap[volumeType].price_per_iops_month = pricePerUnit;
      } else if (isThroughput) {
        ebsMap[volumeType].price_per_throughput_month = pricePerUnit;
      } else {
        ebsMap[volumeType].price_per_gb_month = pricePerUnit;
      }
    }
  }

  let ebsPricingCount = 0;
  for (const volumeType of Object.keys(ebsMap)) {
    await upsertEBSPricing(ebsMap[volumeType]);
    ebsPricingCount++;
  }

  logger.info('EC2 pricing sync debug', {
    total_products: totalProducts,
    product_families: productFamilyCounts,
    ebs_map_size: Object.keys(ebsMap).length
  });

  logger.info('EC2 pricing sync completed', {
    region: REGION,
    instance_pricing_rows: instancePricingCount,
    ebs_pricing_rows: ebsPricingCount
  });

  return {
    instance_pricing_rows: instancePricingCount,
    ebs_pricing_rows: ebsPricingCount
  };
}

module.exports = {
  syncEC2Pricing
};