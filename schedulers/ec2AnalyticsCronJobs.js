const cron = require('node-cron');
const logger = require('../../../utils/logger');
const { collectHourlyRDSMetrics, collectOvernightRDSMetrics } = require('../../rds/scripts/collectRDSMetrics');
const { collectHourlyEC2Metrics, collectOvernightEC2Metrics } = require('../../ec2/scripts/collectEC2Metrics');
const { collectHourlyASGMetrics, collectOvernightASGMetrics } = require('../../asg/scripts/collectASGMetrics');
const { cleanupOldHourlyMetrics } = require('../../db/rds/rdsHourlyAnalyticsRepository');
const { cleanupOldEC2HourlyMetrics } = require('../../ec2/db/ec2HourlyAnalyticsRepository');
const { cleanupOldEC2AnalyticsData } = require('../../ec2/db/ec2AnalyticsRepository');
const { cleanupOldASGHourlyMetrics } = require('../../asg/db/asgHourlyAnalyticsRepository');
const { cleanupOldASGAnalyticsData } = require('../../asg/db/asgAnalyticsRepository');

let hourlyMetricsCronJob = null;
let overnightMetricsCronJob = null;
let hourlyCleanupCronJob = null;
let hourlyEC2MetricsCronJob = null;
let overnightEC2MetricsCronJob = null;
let ec2CleanupCronJob = null;
let hourlyASGMetricsCronJob = null;
let overnightASGMetricsCronJob = null;
let asgCleanupCronJob = null;

function initAnalyticsCronJobs() {
  hourlyMetricsCronJob = cron.schedule('0 * * * *', async () => {
    logger.info('Scheduled job started: Hourly RDS metrics collection');

    try {
      const result = await collectHourlyRDSMetrics();
      logger.info('Hourly RDS metrics collection completed', {
        metric_timestamp: result.metric_timestamp,
        instances_processed: result.instances_processed,
        total_time_ms: result.total_time_ms
      });
    } catch (error) {
      logger.error('Hourly RDS metrics collection failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('Hourly Metrics Scheduler initialized: RDS hourly metrics collection every hour');

  hourlyEC2MetricsCronJob = cron.schedule('0 * * * *', async () => {
    logger.info('Scheduled job started: Hourly EC2 metrics collection');

    try {
      const result = await collectHourlyEC2Metrics();
      logger.info('Hourly EC2 metrics collection completed', {
        metric_timestamp: result.metric_timestamp,
        instances_processed: result.instances_processed,
        instances_excluded: result.instances_excluded,
        total_time_ms: result.total_time_ms
      });
    } catch (error) {
      logger.error('Hourly EC2 metrics collection failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('Hourly EC2 Metrics Scheduler initialized: EC2 hourly metrics collection every hour');

  overnightMetricsCronJob = cron.schedule('20 7 * * *', async () => {
    logger.info('Scheduled job started: Overnight RDS metrics collection');

    try {
      const result = await collectOvernightRDSMetrics();
      logger.info('Overnight RDS metrics collection completed', {
        date: result.date,
        instances_processed: result.instances_processed,
        total_time_ms: result.total_time_ms
      });
    } catch (error) {
      logger.error('Overnight RDS metrics collection failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('Overnight Metrics Scheduler initialized: RDS overnight metrics collection daily at 7:20 AM IST');

  overnightEC2MetricsCronJob = cron.schedule('20 7 * * *', async () => {
    logger.info('Scheduled job started: Overnight EC2 metrics collection');

    try {
      const result = await collectOvernightEC2Metrics();
      logger.info('Overnight EC2 metrics collection completed', {
        date: result.date,
        instances_processed: result.instances_processed,
        instances_excluded: result.instances_excluded,
        instances_skipped: result.instances_skipped,
        total_time_ms: result.total_time_ms
      });
    } catch (error) {
      logger.error('Overnight EC2 metrics collection failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('Overnight EC2 Metrics Scheduler initialized: EC2 overnight metrics collection daily at 7:20 AM IST');

  hourlyCleanupCronJob = cron.schedule('0 3 * * *', async () => {
    logger.info('Scheduled job started: Cleanup old hourly metrics');

    try {
      const result = await cleanupOldHourlyMetrics();
      logger.info('Old hourly metrics cleanup completed', {
        cluster_rows_deleted: result.cluster_rows_deleted,
        aurora_instance_rows_deleted: result.aurora_instance_rows_deleted,
        instance_rows_deleted: result.instance_rows_deleted
      });
    } catch (error) {
      logger.error('Hourly metrics cleanup failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('Hourly Cleanup Scheduler initialized: Cleanup old hourly metrics daily at 3:00 AM IST');

  ec2CleanupCronJob = cron.schedule('0 3 * * *', async () => {
    logger.info('Scheduled job started: Cleanup old EC2 metrics');

    try {
      const hourlyResult = await cleanupOldEC2HourlyMetrics();
      const dailyResult = await cleanupOldEC2AnalyticsData();
      logger.info('Old EC2 metrics cleanup completed', {
        hourly_rows_deleted: hourlyResult.rows_deleted,
        daily_rows_deleted: dailyResult.rows_deleted
      });
    } catch (error) {
      logger.error('EC2 metrics cleanup failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('EC2 Cleanup Scheduler initialized: Cleanup old EC2 metrics daily at 3:00 AM IST');

  hourlyASGMetricsCronJob = cron.schedule('0 * * * *', async () => {
    logger.info('Scheduled job started: Hourly ASG metrics collection');

    try {
      const result = await collectHourlyASGMetrics();
      logger.info('Hourly ASG metrics collection completed', {
        metric_timestamp: result.metric_timestamp,
        asgs_processed: result.asgs_processed,
        instances_processed: result.instances_processed,
        total_time_ms: result.total_time_ms
      });
    } catch (error) {
      logger.error('Hourly ASG metrics collection failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('Hourly ASG Metrics Scheduler initialized: ASG hourly metrics collection every hour');

  overnightASGMetricsCronJob = cron.schedule('20 7 * * *', async () => {
    logger.info('Scheduled job started: Overnight ASG metrics aggregation');

    try {
      const result = await collectOvernightASGMetrics();
      logger.info('Overnight ASG metrics aggregation completed', {
        date: result.date,
        asgs_processed: result.asgs_processed,
        instances_processed: result.instances_processed,
        instances_skipped: result.instances_skipped,
        total_time_ms: result.total_time_ms
      });
    } catch (error) {
      logger.error('Overnight ASG metrics aggregation failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('Overnight ASG Metrics Scheduler initialized: ASG overnight metrics aggregation daily at 7:20 AM IST');

  asgCleanupCronJob = cron.schedule('0 3 * * *', async () => {
    logger.info('Scheduled job started: Cleanup old ASG metrics');

    try {
      const hourlyResult = await cleanupOldASGHourlyMetrics();
      const dailyResult = await cleanupOldASGAnalyticsData();
      logger.info('Old ASG metrics cleanup completed', {
        hourly_instance_rows_deleted: hourlyResult.instance_rows_deleted,
        hourly_group_rows_deleted: hourlyResult.group_rows_deleted,
        daily_instance_rows_deleted: dailyResult.instance_rows_deleted,
        daily_group_rows_deleted: dailyResult.group_rows_deleted
      });
    } catch (error) {
      logger.error('ASG metrics cleanup failed', { error: error.message });
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  logger.info('ASG Cleanup Scheduler initialized: Cleanup old ASG metrics daily at 3:00 AM IST');
}

function destroyAnalyticsCronJobs() {
  if (hourlyMetricsCronJob) {
    hourlyMetricsCronJob.destroy();
    hourlyMetricsCronJob = null;
  }
  if (overnightMetricsCronJob) {
    overnightMetricsCronJob.destroy();
    overnightMetricsCronJob = null;
  }
  if (hourlyCleanupCronJob) {
    hourlyCleanupCronJob.destroy();
    hourlyCleanupCronJob = null;
  }
  if (hourlyEC2MetricsCronJob) {
    hourlyEC2MetricsCronJob.destroy();
    hourlyEC2MetricsCronJob = null;
  }
  if (overnightEC2MetricsCronJob) {
    overnightEC2MetricsCronJob.destroy();
    overnightEC2MetricsCronJob = null;
  }
  if (ec2CleanupCronJob) {
    ec2CleanupCronJob.destroy();
    ec2CleanupCronJob = null;
  }
  if (hourlyASGMetricsCronJob) {
    hourlyASGMetricsCronJob.destroy();
    hourlyASGMetricsCronJob = null;
  }
  if (overnightASGMetricsCronJob) {
    overnightASGMetricsCronJob.destroy();
    overnightASGMetricsCronJob = null;
  }
  if (asgCleanupCronJob) {
    asgCleanupCronJob.destroy();
    asgCleanupCronJob = null;
  }
  logger.info('All analytics schedulers destroyed');
}

module.exports = {
  initAnalyticsCronJobs,
  destroyAnalyticsCronJobs
};
