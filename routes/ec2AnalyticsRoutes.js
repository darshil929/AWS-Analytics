const express = require('express');
const { requirePermission } = require('../auth/middleware/authMiddleware');
const { 
  getECSSummaryAnalytics,
  getECSClusterAnalytics,
  getClusterDateAnalytics,
  getServiceAnalytics,
  getServiceDailyMetrics,
  getServiceHourlyMetrics
} = require('../ecs/controller/analyticsController');
const {
  getEC2InstanceAnalytics,
  getEC2InstanceDailyMetrics,
  getEC2InstanceHourlyMetrics
} = require('../ec2/controller/ec2AnalyticsController');
const {
  getRDSAnalyticsSummaryController,
  getAuroraClusterAnalytics,
  getAuroraClusterMetrics,
  getAuroraInstanceMetricsHistoryController,
  getRDSInstanceAnalytics,
  getRDSInstanceMetricsHistoryController,
  getDocumentDBClusterAnalytics,
  getDocumentDBClusterMetrics,
  getDocumentDBInstanceMetricsHistoryController,
  getRDSInstanceDailyMetrics,
  getRDSInstanceHourlyMetrics,
  getAuroraInstanceDailyMetrics,
  getAuroraInstanceHourlyMetrics,
  getDocumentDBInstanceDailyMetrics,
  getDocumentDBInstanceHourlyMetrics
} = require('./rds/rdsAnalyticsController');
const {
  getASGGroupAnalytics,
  getASGGroupMetrics,
  getASGInstanceDailyMetrics,
  getASGInstanceHourlyMetrics
} = require('../asg/controller/asgAnalyticsController');

const router = express.Router();

router.get('/ecs/summary/:from_date/:to_date', requirePermission('analytics:read'), getECSSummaryAnalytics);
router.get('/ecs/clusters/:from_date/:to_date', requirePermission('analytics:read'), getECSClusterAnalytics);
router.get('/ecs/clusters/:cluster_name/dates/:from_date/:to_date', requirePermission('analytics:read'), getClusterDateAnalytics);
router.get('/ecs/clusters/:cluster_name/services/:date', requirePermission('analytics:read'), getServiceAnalytics);
router.get('/ecs/services/:service_arn/metrics/history/daily', requirePermission('analytics:read'), getServiceDailyMetrics);
router.get('/ecs/services/:service_arn/metrics/history/hourly/:date', requirePermission('analytics:read'), getServiceHourlyMetrics);

router.get('/ec2/instances/:from_date/:to_date', requirePermission('analytics:read'), getEC2InstanceAnalytics);
router.get('/ec2/instances/:instance_id/metrics/history/daily', requirePermission('analytics:read'), getEC2InstanceDailyMetrics);
router.get('/ec2/instances/:instance_id/metrics/history/hourly/:date', requirePermission('analytics:read'), getEC2InstanceHourlyMetrics);

router.get('/rds/summary/:from_date/:to_date', requirePermission('analytics:read'), getRDSAnalyticsSummaryController);
router.get('/rds/aurora/clusters/:from_date/:to_date', requirePermission('analytics:read'), getAuroraClusterAnalytics);
router.get('/rds/aurora/clusters/:clusterIdentifier/metrics/:from_date/:to_date', requirePermission('analytics:read'), getAuroraClusterMetrics);
router.get('/rds/instances/:from_date/:to_date', requirePermission('analytics:read'), getRDSInstanceAnalytics);

router.get('/rds/docdb/clusters/:from_date/:to_date', requirePermission('analytics:read'), getDocumentDBClusterAnalytics);
router.get('/rds/docdb/clusters/:clusterIdentifier/metrics/:from_date/:to_date', requirePermission('analytics:read'), getDocumentDBClusterMetrics);

router.get('/rds/instances/:db_identifier/metrics/history/daily', requirePermission('analytics:read'), getRDSInstanceDailyMetrics);
router.get('/rds/instances/:db_identifier/metrics/history/hourly/:date', requirePermission('analytics:read'), getRDSInstanceHourlyMetrics);
router.get('/rds/aurora/instances/:db_identifier/metrics/history/daily', requirePermission('analytics:read'), getAuroraInstanceDailyMetrics);
router.get('/rds/aurora/instances/:db_identifier/metrics/history/hourly/:date', requirePermission('analytics:read'), getAuroraInstanceHourlyMetrics);
router.get('/rds/docdb/instances/:db_identifier/metrics/history/daily', requirePermission('analytics:read'), getDocumentDBInstanceDailyMetrics);
router.get('/rds/docdb/instances/:db_identifier/metrics/history/hourly/:date', requirePermission('analytics:read'), getDocumentDBInstanceHourlyMetrics);

router.get('/asg/groups/:from_date/:to_date', requirePermission('analytics:read'), getASGGroupAnalytics);
router.get('/asg/groups/:asg_name/metrics/:from_date/:to_date', requirePermission('analytics:read'), getASGGroupMetrics);
router.get('/asg/instances/:instance_id/metrics/history/daily', requirePermission('analytics:read'), getASGInstanceDailyMetrics);
router.get('/asg/instances/:instance_id/metrics/history/hourly/:date', requirePermission('analytics:read'), getASGInstanceHourlyMetrics);

module.exports = router;
