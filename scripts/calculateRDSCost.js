const { getInstancePrice, getStoragePrice } = require('../db/pricing/pricingRepository');
const { getEngineCategory } = require('./engineUtils');
const logger = require('../../../utils/logger');

const REGION = 'ap-south-1';
const HOURS_IN_MONTH = 730;
const OVERNIGHT_HOURS = 9;
const OVERNIGHT_SECONDS = OVERNIGHT_HOURS * 3600;

async function calculateRDSCost(params) {
  const {
    instance_class,
    engine,
    storage_gb,
    storage_type = null,
    provisioned_iops = 0,
    avg_read_iops = 0,
    avg_write_iops = 0,
    hours_ran = OVERNIGHT_HOURS,
    is_stopped = false
  } = params;

  const engineCategory = getEngineCategory(engine);

  let instanceCost = 0;
  let storageCost = 0;
  let iopsCost = 0;

  if (is_stopped) {
    instanceCost = 0;
    iopsCost = 0;
  } else {
    const pricePerHour = await getInstancePrice(instance_class, engine, REGION, 'Single-AZ');
    
    if (pricePerHour === null) {
      logger.warn(`Instance pricing not found: ${instance_class}, engine: ${engine}, region: ${REGION}`);
    } else {
      instanceCost = parseFloat((pricePerHour * hours_ran).toFixed(4));
    }
  }

  if (engineCategory === 'aurora' || engineCategory === 'docdb') {
    const storagePrice = await getStoragePrice(engineCategory, `${engineCategory}-storage`, REGION);
    
    if (storagePrice === null) {
      logger.warn(`Storage pricing not found: ${engineCategory}-storage, region: ${REGION}`);
    } else {
      storageCost = parseFloat(((storage_gb * storagePrice.price_per_gb_month / HOURS_IN_MONTH) * hours_ran).toFixed(4));

      if (!is_stopped && storagePrice.price_per_io_million > 0) {
        const totalReadOps = avg_read_iops * OVERNIGHT_SECONDS;
        const totalWriteOps = avg_write_iops * OVERNIGHT_SECONDS;
        const totalIOOps = totalReadOps + totalWriteOps;
        
        iopsCost = parseFloat(((totalIOOps / 1000000) * storagePrice.price_per_io_million).toFixed(4));
        
        logger.info(`${engineCategory} I/O cost calculated`, {
          instance_class,
          avg_read_iops,
          avg_write_iops,
          total_io_ops: totalIOOps,
          io_cost: iopsCost
        });
      }
    }

  } else {
    const actualStorageType = storage_type || 'gp3';
    const storagePrice = await getStoragePrice('rds', actualStorageType, REGION);
    
    if (storagePrice === null) {
      logger.warn(`Storage pricing not found: ${actualStorageType}, region: ${REGION}`);
    } else {
      storageCost = parseFloat(((storage_gb * storagePrice.price_per_gb_month / HOURS_IN_MONTH) * hours_ran).toFixed(4));

      if (!is_stopped && ['io1', 'io2'].includes(actualStorageType) && provisioned_iops > 0 && storagePrice.price_per_iops_month > 0) {
        iopsCost = parseFloat(((provisioned_iops * storagePrice.price_per_iops_month / HOURS_IN_MONTH) * hours_ran).toFixed(4));
      }
    }
  }

  const totalCost = parseFloat((instanceCost + storageCost + iopsCost).toFixed(4));

  return {
    instance_cost: instanceCost,
    storage_cost: storageCost,
    io_cost: iopsCost,
    total_cost: totalCost
  };
}

module.exports = {
  calculateRDSCost
};
