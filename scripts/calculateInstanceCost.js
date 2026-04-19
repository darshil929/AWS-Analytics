const { getInstancePrice, getEBSPrice } = require('../db/pricingRepository');
const logger = require('../../../../utils/logger');

const REGION = 'ap-south-1';
const HOURS_IN_MONTH = 730;
const IOPS_VOLUME_TYPES = ['gp3', 'io1', 'io2'];

async function calculateInstanceCost(instanceType, os, attachedVolumes = [], hoursRan = 1, isStopped = false) {
  let instanceCost = 0;
  let volumesCost = 0;

  if (!isStopped) {
    const pricePerHour = await getInstancePrice(instanceType, REGION, os);

    if (pricePerHour === null) {
      logger.warn(`Instance pricing not found: ${instanceType}, os: ${os}, region: ${REGION}`);
    } else {
      instanceCost = parseFloat((pricePerHour * hoursRan).toFixed(4));
    }
  }

  for (const volume of attachedVolumes) {
    const ebsPrice = await getEBSPrice(volume.volume_type, REGION);

    if (ebsPrice === null) {
      logger.warn(`EBS pricing not found: ${volume.volume_type}, region: ${REGION}`);
      continue;
    }

    const gbCost = (ebsPrice.price_per_gb_month / HOURS_IN_MONTH) * hoursRan * volume.size_gb;
    let volumeCost = gbCost;

    if (IOPS_VOLUME_TYPES.includes(volume.volume_type)) {
      if (ebsPrice.price_per_iops_month > 0 && volume.iops) {
        volumeCost += (ebsPrice.price_per_iops_month / HOURS_IN_MONTH) * hoursRan * volume.iops;
      }
      if (ebsPrice.price_per_throughput_month > 0 && volume.throughput_mbps) {
        volumeCost += (ebsPrice.price_per_throughput_month / HOURS_IN_MONTH) * hoursRan * volume.throughput_mbps;
      }
    }

    volumesCost += volumeCost;
  }

  volumesCost = parseFloat(volumesCost.toFixed(4));
  const totalCost = parseFloat((instanceCost + volumesCost).toFixed(4));

  return {
    instance_cost: instanceCost,
    volumes_cost: volumesCost,
    total_cost: totalCost
  };
}

module.exports = {
  calculateInstanceCost
};
