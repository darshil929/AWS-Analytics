const cron = require('node-cron');
const logger = require('../../../../utils/logger');
const { syncEC2Pricing } = require('../scripts/syncEC2Pricing');
const { syncRDSPricing } = require('../../rds/scripts/syncRDSPricing');

let pricingCronJob = null;

function initPricingScheduler() {
  pricingCronJob = cron.schedule('0 2 1 * *', async () => {
    logger.info('Scheduled job started: EC2 and RDS pricing sync');

    try {
      const ec2Result = await syncEC2Pricing();
      logger.info('EC2 pricing sync completed', {
        instance_pricing_rows: ec2Result.instance_pricing_rows,
        ebs_pricing_rows: ec2Result.ebs_pricing_rows
      });
    } catch (error) {
      logger.error('EC2 pricing sync failed', { error: error.message });
    }

    try {
      const rdsResult = await syncRDSPricing();
      logger.info('RDS pricing sync completed', {
        instance_pricing_rows: rdsResult.instance_pricing_rows,
        storage_pricing_rows: rdsResult.storage_pricing_rows
      });
    } catch (error) {
      logger.error('RDS pricing sync failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('Pricing Scheduler initialized: EC2 and RDS pricing sync on 1st of every month at 2:00 AM IST');
}

function destroyPricingScheduler() {
  if (pricingCronJob) {
    pricingCronJob.destroy();
    pricingCronJob = null;
  }
  logger.info('Pricing scheduler destroyed');
}

module.exports = {
  initPricingScheduler,
  destroyPricingScheduler
};
