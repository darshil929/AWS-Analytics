const { 
  getRDSAnalyticsSummary,
  getAuroraClusterAnalyticsSummary,
  getDocumentDBClusterAnalyticsSummary,
  getAuroraClusterMetrics,
  getDocumentDBClusterMetrics,
  getAuroraInstanceMetricsHistory,
  getClusterByIdentifier,
  getInstanceMetricsByDateRange,
  getInstanceMetricsHistory,
  getDailyInstanceMetrics,
  getDailyAuroraInstanceMetrics
} = require('../../db/rds/rdsAnalyticsRepository');
const {
  getHourlyInstanceMetrics,
  getHourlyAuroraInstanceMetrics
} = require('../../db/rds/rdsHourlyAnalyticsRepository');
const { 
  normalizeToKolkataDate,
  getRetentionWindow,
  isDateInRetentionWindow
} = require('../../utils/dateUtils');
const logger = require('../../../utils/logger');

function isValidDateFormat(dateStr) {
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRegex.test(dateStr)) {
    return false;
  }
  
  const date = new Date(dateStr);
  const timestamp = date.getTime();
  
  if (typeof timestamp !== 'number' || Number.isNaN(timestamp)) {
    return false;
  }
  
  return dateStr === date.toISOString().split('T')[0];
}

async function getRDSAnalyticsSummaryController(req, res) {
  try {
    let { from_date, to_date } = req.params;

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date and to_date are required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    from_date = normalizeToKolkataDate(from_date);
    to_date = normalizeToKolkataDate(to_date);

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isValidDateFormat(from_date) || !isValidDateFormat(to_date)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (from_date > to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date must be less than or equal to to_date',
          code: 'INVALID_DATE_RANGE'
        }
      });
    }

    if (!isDateInRetentionWindow(from_date) || !isDateInRetentionWindow(to_date)) {
      const { oldestDate, newestDate, retentionDays } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date range outside retention window. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUTSIDE_RETENTION',
          retention_window: {
            oldest_date: oldestDate,
            newest_date: newestDate,
            retention_days: retentionDays
          }
        }
      });
    }

    const summary = await getRDSAnalyticsSummary(from_date, to_date);

    return res.status(200).json({
      success: true,
      data: summary
    });

  } catch (error) {
    logger.error('Failed to get RDS analytics summary', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve RDS analytics summary',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getAuroraClusterAnalytics(req, res) {
  try {
    let { from_date, to_date } = req.params;

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date and to_date are required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    from_date = normalizeToKolkataDate(from_date);
    to_date = normalizeToKolkataDate(to_date);

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isValidDateFormat(from_date) || !isValidDateFormat(to_date)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (from_date > to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date must be less than or equal to to_date',
          code: 'INVALID_DATE_RANGE'
        }
      });
    }

    if (!isDateInRetentionWindow(from_date) || !isDateInRetentionWindow(to_date)) {
      const { oldestDate, newestDate, retentionDays } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date range outside retention window. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUTSIDE_RETENTION',
          retention_window: {
            oldest_date: oldestDate,
            newest_date: newestDate,
            retention_days: retentionDays
          }
        }
      });
    }

    const clusters = await getAuroraClusterAnalyticsSummary(from_date, to_date);

    const formattedClusters = clusters.map(cluster => ({
      cluster_identifier: cluster.cluster_identifier,
      cluster_name: cluster.cluster_name,
      max_total_instances: cluster.max_total_instances,
      total_approx_cost: parseFloat(cluster.total_approx_cost?.toFixed(2)) || 0,
      active_days: cluster.active_days,
      avg_cpu_utilization: parseFloat(cluster.avg_cpu_utilization?.toFixed(2)) || 0,
      avg_database_connections: Math.round(cluster.avg_database_connections) || 0,
      avg_read_iops: parseFloat(cluster.avg_read_iops?.toFixed(2)) || 0,
      avg_write_iops: parseFloat(cluster.avg_write_iops?.toFixed(2)) || 0,
      avg_memory_utilization: parseFloat(cluster.avg_memory_utilization?.toFixed(2)) || 0,
      turned_on_by_aws_console: cluster.turned_on_by_aws_console || false,
      total_vcpu: cluster.total_vcpu || null,
      total_memory_gb: cluster.total_memory_gb || null,
      read_iops: cluster.cluster_read_iops || null,
      write_iops: cluster.cluster_write_iops || null
    }));

    return res.status(200).json({
      success: true,
      data: {
        clusters: formattedClusters,
        from_date: from_date,
        to_date: to_date,
        total_clusters: formattedClusters.length
      }
    });

  } catch (error) {
    logger.error('Failed to get Aurora cluster analytics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve cluster analytics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getAuroraClusterMetricsController(req, res) {
  try {
    let { clusterIdentifier, from_date, to_date } = req.params;

    if (!clusterIdentifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'cluster_identifier is required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date and to_date are required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    from_date = normalizeToKolkataDate(from_date);
    to_date = normalizeToKolkataDate(to_date);

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isValidDateFormat(from_date) || !isValidDateFormat(to_date)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (from_date > to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date must be less than or equal to to_date',
          code: 'INVALID_DATE_RANGE'
        }
      });
    }

    if (!isDateInRetentionWindow(from_date) || !isDateInRetentionWindow(to_date)) {
      const { oldestDate, newestDate, retentionDays } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date range outside retention window. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUTSIDE_RETENTION',
          retention_window: {
            oldest_date: oldestDate,
            newest_date: newestDate,
            retention_days: retentionDays
          }
        }
      });
    }

    const result = await getAuroraClusterMetrics(clusterIdentifier, from_date, to_date);

    if (!result) {
      return res.status(404).json({
        success: false,
        error: {
          message: `Cluster not found: ${clusterIdentifier}`,
          code: 'CLUSTER_NOT_FOUND'
        }
      });
    }

    const instances = result.instances.map(inst => ({
      db_identifier: inst.db_identifier,
      instance_class: inst.instance_class,
      role: inst.role,
      status: inst.status,
      vcpu: inst.vcpu || null,
      memory_gb: inst.memory_gb || null,
      read_iops: inst.configured_read_iops || null,
      write_iops: inst.configured_write_iops || null,
      avg_cpu_utilization: parseFloat(inst.avg_cpu_utilization?.toFixed(2)) || 0,
      avg_database_connections: Math.round(inst.avg_database_connections) || 0,
      avg_read_iops: parseFloat(inst.avg_read_iops?.toFixed(2)) || 0,
      avg_write_iops: parseFloat(inst.avg_write_iops?.toFixed(2)) || 0,
      avg_memory_utilization: parseFloat(inst.avg_memory_utilization?.toFixed(2)) || 0,
      days_active: inst.days_active,
      daily_metrics: inst.daily_metrics
    }));

    const fromDateObj = new Date(from_date);
    const toDateObj = new Date(to_date);
    const timeDiff = toDateObj.getTime() - fromDateObj.getTime();
    const totalDays = Math.ceil(timeDiff / (1000 * 3600 * 24));

    return res.status(200).json({
      success: true,
      data: {
        cluster_info: result.cluster_info,
        cluster_avg_metrics: {
          avg_cpu_utilization: parseFloat(result.cluster_avg_metrics?.avg_cpu_utilization?.toFixed(2)) || 0,
          avg_database_connections: Math.round(result.cluster_avg_metrics?.avg_database_connections) || 0,
          avg_read_iops: parseFloat(result.cluster_avg_metrics?.avg_read_iops?.toFixed(2)) || 0,
          avg_write_iops: parseFloat(result.cluster_avg_metrics?.avg_write_iops?.toFixed(2)) || 0,
          avg_memory_utilization: parseFloat(result.cluster_avg_metrics?.avg_memory_utilization?.toFixed(2)) || 0,
          total_cost: parseFloat(result.cluster_avg_metrics?.total_cost?.toFixed(2)) || 0
        },
        instances: instances,
        metric_summary: {
          date_range: {
            start: from_date,
            end: to_date
          },
          total_days: totalDays,
          total_instances: instances.length
        }
      }
    });

  } catch (error) {
    logger.error('Failed to get Aurora cluster metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve cluster metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getAuroraInstanceMetricsHistoryController(req, res) {
  try {
    const { db_identifier } = req.params;

    if (!db_identifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'db_identifier is required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    const metricsData = await getAuroraInstanceMetricsHistory(db_identifier);

    if (!metricsData || metricsData.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No metrics found for the specified instance',
          code: 'NOT_FOUND'
        }
      });
    }

    const firstRecord = metricsData[0];

    const metrics = metricsData.map(m => ({
      date: m.date,
      cpu: m.cpu,
      connections: m.connections,
      read_iops: m.read_iops,
      write_iops: m.write_iops,
      memory_utilization: m.memory_utilization,
      io_cost: m.io_cost,
      turned_on_by_aws_console: m.turned_on_by_aws_console,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        db_identifier: db_identifier,
        vcpu: firstRecord.vcpu || null,
        memory_gb: firstRecord.memory_gb || null,
        read_iops: firstRecord.configured_read_iops || null,
        write_iops: firstRecord.configured_write_iops || null,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get Aurora instance metrics history', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve instance metrics history',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getRDSInstanceAnalytics(req, res) {
  try {
    let { from_date, to_date } = req.params;

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date and to_date are required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    from_date = normalizeToKolkataDate(from_date);
    to_date = normalizeToKolkataDate(to_date);

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isValidDateFormat(from_date) || !isValidDateFormat(to_date)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (from_date > to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date must be less than or equal to to_date',
          code: 'INVALID_DATE_RANGE'
        }
      });
    }

    if (!isDateInRetentionWindow(from_date) || !isDateInRetentionWindow(to_date)) {
      const { oldestDate, newestDate, retentionDays } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date range outside retention window. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUTSIDE_RETENTION',
          retention_window: {
            oldest_date: oldestDate,
            newest_date: newestDate,
            retention_days: retentionDays
          }
        }
      });
    }

    const metrics = await getInstanceMetricsByDateRange(from_date, to_date);

    const instanceMap = {};
    for (const metric of metrics) {
      const dbId = metric.db_identifier;
      if (!instanceMap[dbId]) {
        instanceMap[dbId] = {
          db_identifier: metric.db_identifier,
          db_name: metric.db_name,
          instance_class: metric.instance_class,
          engine: metric.engine,
          vcpu: metric.vcpu || null,
          memory_gb: metric.memory_gb || null,
          provisioned_iops: metric.provisioned_iops || null,
          daily_metrics: [],
          total_cpu: 0,
          total_connections: 0,
          total_read_iops: 0,
          total_write_iops: 0,
          total_memory_utilization: 0,
          total_cost: 0,
          count: 0,
          turned_on_by_console: false,
          actual_status: null
        };
      }
      
      instanceMap[dbId].daily_metrics.push({
        date: metric.date,
        cpu: metric.avg_cpu_utilization,
        connections: metric.avg_connections,
        read_iops: metric.avg_read_iops,
        write_iops: metric.avg_write_iops,
        memory_utilization: metric.avg_memory_utilization,
        approx_cost: metric.approx_cost,
        io_cost: metric.io_cost,
        turned_on_by_aws_console: metric.turned_on_by_aws_console,
        turned_off_by_aws_console: metric.turned_off_by_aws_console,
        actual_status: metric.actual_status
      });
      instanceMap[dbId].total_cpu += metric.avg_cpu_utilization || 0;
      instanceMap[dbId].total_connections += metric.avg_connections || 0;
      instanceMap[dbId].total_read_iops += metric.avg_read_iops || 0;
      instanceMap[dbId].total_write_iops += metric.avg_write_iops || 0;
      instanceMap[dbId].total_memory_utilization += metric.avg_memory_utilization || 0;
      instanceMap[dbId].total_cost += metric.approx_cost || 0;
      instanceMap[dbId].count++;
      
      if (metric.turned_on_by_aws_console) {
        instanceMap[dbId].turned_on_by_console = true;
      }
      if (metric.actual_status) {
        instanceMap[dbId].actual_status = metric.actual_status;
      }
    }

    const instances = Object.values(instanceMap).map(inst => ({
      db_identifier: inst.db_identifier,
      db_name: inst.db_name,
      instance_class: inst.instance_class,
      engine: inst.engine,
      vcpu: inst.vcpu,
      memory_gb: inst.memory_gb,
      provisioned_iops: inst.provisioned_iops,
      avg_cpu_utilization: inst.count > 0 ? parseFloat((inst.total_cpu / inst.count).toFixed(2)) : 0,
      avg_connections: inst.count > 0 ? Math.round(inst.total_connections / inst.count) : 0,
      avg_read_iops: inst.count > 0 ? parseFloat((inst.total_read_iops / inst.count).toFixed(2)) : 0,
      avg_write_iops: inst.count > 0 ? parseFloat((inst.total_write_iops / inst.count).toFixed(2)) : 0,
      avg_memory_utilization: inst.count > 0 ? parseFloat((inst.total_memory_utilization / inst.count).toFixed(2)) : 0,
      approx_cost: parseFloat(inst.total_cost.toFixed(2)),
      active_days_count: inst.daily_metrics.length,
      turned_on_by_aws_console: inst.turned_on_by_console,
      actual_status: inst.actual_status,
      daily_metrics: inst.daily_metrics.sort((a, b) => b.date.localeCompare(a.date))
    }));

    return res.status(200).json({
      success: true,
      data: {
        from_date: from_date,
        to_date: to_date,
        instances: instances,
        total_instances: instances.length
      }
    });

  } catch (error) {
    logger.error('Failed to get RDS instance analytics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve RDS instance analytics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getRDSInstanceMetricsHistoryController(req, res) {
  try {
    const { db_identifier } = req.params;

    if (!db_identifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'db_identifier is required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    const metricsData = await getInstanceMetricsHistory(db_identifier);

    if (!metricsData || metricsData.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No metrics found for the specified instance',
          code: 'NOT_FOUND'
        }
      });
    }

    const instanceInfo = metricsData[0];
    const metrics = metricsData.map(m => ({
      date: m.date,
      cpu: m.cpu,
      connections: m.connections,
      read_iops: m.read_iops,
      write_iops: m.write_iops,
      memory_utilization: m.memory_utilization,
      io_cost: m.io_cost,
      turned_on_by_aws_console: m.turned_on_by_aws_console,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        db_identifier: instanceInfo.db_identifier,
        db_name: instanceInfo.db_name,
        instance_class: instanceInfo.instance_class,
        engine: instanceInfo.engine,
        vcpu: instanceInfo.vcpu || null,
        memory_gb: instanceInfo.memory_gb || null,
        provisioned_iops: instanceInfo.provisioned_iops || null,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get RDS instance metrics history', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve instance metrics history',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getDocumentDBClusterAnalytics(req, res) {
  try {
    let { from_date, to_date } = req.params;

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date and to_date are required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    from_date = normalizeToKolkataDate(from_date);
    to_date = normalizeToKolkataDate(to_date);

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isValidDateFormat(from_date) || !isValidDateFormat(to_date)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (from_date > to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date must be less than or equal to to_date',
          code: 'INVALID_DATE_RANGE'
        }
      });
    }

    if (!isDateInRetentionWindow(from_date) || !isDateInRetentionWindow(to_date)) {
      const { oldestDate, newestDate, retentionDays } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date range outside retention window. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUTSIDE_RETENTION',
          retention_window: {
            oldest_date: oldestDate,
            newest_date: newestDate,
            retention_days: retentionDays
          }
        }
      });
    }

    const clusters = await getDocumentDBClusterAnalyticsSummary(from_date, to_date);

    const formattedClusters = clusters.map(cluster => ({
      cluster_identifier: cluster.cluster_identifier,
      cluster_name: cluster.cluster_name,
      max_total_instances: cluster.max_total_instances,
      total_approx_cost: parseFloat(cluster.total_approx_cost?.toFixed(2)) || 0,
      active_days: cluster.active_days,
      avg_cpu_utilization: parseFloat(cluster.avg_cpu_utilization?.toFixed(2)) || 0,
      avg_database_connections: Math.round(cluster.avg_database_connections) || 0,
      avg_read_iops: parseFloat(cluster.avg_read_iops?.toFixed(2)) || 0,
      avg_write_iops: parseFloat(cluster.avg_write_iops?.toFixed(2)) || 0,
      avg_memory_utilization: parseFloat(cluster.avg_memory_utilization?.toFixed(2)) || 0,
      turned_on_by_aws_console: cluster.turned_on_by_aws_console || false,
      total_vcpu: cluster.total_vcpu || null,
      total_memory_gb: cluster.total_memory_gb || null,
      read_iops: cluster.cluster_read_iops || null,
      write_iops: cluster.cluster_write_iops || null
    }));

    return res.status(200).json({
      success: true,
      data: {
        clusters: formattedClusters,
        from_date: from_date,
        to_date: to_date,
        total_clusters: formattedClusters.length
      }
    });

  } catch (error) {
    logger.error('Failed to get DocumentDB cluster analytics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve DocumentDB cluster analytics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getDocumentDBClusterMetricsController(req, res) {
  try {
    let { clusterIdentifier, from_date, to_date } = req.params;

    if (!clusterIdentifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'cluster_identifier is required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date and to_date are required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    from_date = normalizeToKolkataDate(from_date);
    to_date = normalizeToKolkataDate(to_date);

    if (!from_date || !to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isValidDateFormat(from_date) || !isValidDateFormat(to_date)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (from_date > to_date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'from_date must be less than or equal to to_date',
          code: 'INVALID_DATE_RANGE'
        }
      });
    }

    if (!isDateInRetentionWindow(from_date) || !isDateInRetentionWindow(to_date)) {
      const { oldestDate, newestDate, retentionDays } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date range outside retention window. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUTSIDE_RETENTION',
          retention_window: {
            oldest_date: oldestDate,
            newest_date: newestDate,
            retention_days: retentionDays
          }
        }
      });
    }

    const result = await getDocumentDBClusterMetrics(clusterIdentifier, from_date, to_date);

    if (!result) {
      return res.status(404).json({
        success: false,
        error: {
          message: `Cluster not found: ${clusterIdentifier}`,
          code: 'CLUSTER_NOT_FOUND'
        }
      });
    }

    const instances = result.instances.map(inst => ({
      db_identifier: inst.db_identifier,
      instance_class: inst.instance_class,
      role: inst.role,
      status: inst.status,
      vcpu: inst.vcpu || null,
      memory_gb: inst.memory_gb || null,
      read_iops: inst.configured_read_iops || null,
      write_iops: inst.configured_write_iops || null,
      avg_cpu_utilization: parseFloat(inst.avg_cpu_utilization?.toFixed(2)) || 0,
      avg_database_connections: Math.round(inst.avg_database_connections) || 0,
      avg_read_iops: parseFloat(inst.avg_read_iops?.toFixed(2)) || 0,
      avg_write_iops: parseFloat(inst.avg_write_iops?.toFixed(2)) || 0,
      avg_memory_utilization: parseFloat(inst.avg_memory_utilization?.toFixed(2)) || 0,
      days_active: inst.days_active,
      daily_metrics: inst.daily_metrics
    }));

    const fromDateObj = new Date(from_date);
    const toDateObj = new Date(to_date);
    const timeDiff = toDateObj.getTime() - fromDateObj.getTime();
    const totalDays = Math.ceil(timeDiff / (1000 * 3600 * 24));

    return res.status(200).json({
      success: true,
      data: {
        cluster_info: result.cluster_info,
        cluster_avg_metrics: {
          avg_cpu_utilization: parseFloat(result.cluster_avg_metrics?.avg_cpu_utilization?.toFixed(2)) || 0,
          avg_database_connections: Math.round(result.cluster_avg_metrics?.avg_database_connections) || 0,
          avg_read_iops: parseFloat(result.cluster_avg_metrics?.avg_read_iops?.toFixed(2)) || 0,
          avg_write_iops: parseFloat(result.cluster_avg_metrics?.avg_write_iops?.toFixed(2)) || 0,
          avg_memory_utilization: parseFloat(result.cluster_avg_metrics?.avg_memory_utilization?.toFixed(2)) || 0,
          total_cost: parseFloat(result.cluster_avg_metrics?.total_cost?.toFixed(2)) || 0
        },
        instances: instances,
        metric_summary: {
          date_range: {
            start: from_date,
            end: to_date
          },
          total_days: totalDays,
          total_instances: instances.length
        }
      }
    });

  } catch (error) {
    logger.error('Failed to get DocumentDB cluster metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve DocumentDB cluster metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getDocumentDBInstanceMetricsHistoryController(req, res) {
  try {
    const { db_identifier } = req.params;

    if (!db_identifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'db_identifier is required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    const metricsData = await getAuroraInstanceMetricsHistory(db_identifier);

    if (!metricsData || metricsData.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No metrics found for the specified instance',
          code: 'NOT_FOUND'
        }
      });
    }

    const firstRecord = metricsData[0];

    const metrics = metricsData.map(m => ({
      date: m.date,
      cpu: m.cpu,
      connections: m.connections,
      read_iops: m.read_iops,
      write_iops: m.write_iops,
      memory_utilization: m.memory_utilization,
      io_cost: m.io_cost,
      turned_on_by_aws_console: m.turned_on_by_aws_console,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        db_identifier: db_identifier,
        vcpu: firstRecord.vcpu || null,
        memory_gb: firstRecord.memory_gb || null,
        read_iops: firstRecord.configured_read_iops || null,
        write_iops: firstRecord.configured_write_iops || null,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get DocumentDB instance metrics history', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve DocumentDB instance metrics history',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getRDSInstanceDailyMetrics(req, res) {
  try {
    const { db_identifier } = req.params;

    if (!db_identifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'db_identifier is required',
          code: 'MISSING_PARAMETER'
        }
      });
    }

    const metricsData = await getDailyInstanceMetrics(db_identifier);

    if (!metricsData || metricsData.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No metrics found for the specified instance',
          code: 'NOT_FOUND'
        }
      });
    }

    const firstRecord = metricsData[0];

    const metrics = metricsData.map(m => ({
      date: m.date,
      cpu: m.cpu,
      connections: m.connections,
      read_iops: m.read_iops,
      write_iops: m.write_iops,
      memory_utilization: m.memory_utilization,
      cost: m.cost,
      io_cost: m.io_cost,
      turned_on_by_aws_console: m.turned_on_by_aws_console,
      turned_off_by_aws_console: m.turned_off_by_aws_console,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        db_identifier: db_identifier,
        vcpu: firstRecord.vcpu || null,
        memory_gb: firstRecord.memory_gb || null,
        provisioned_iops: firstRecord.provisioned_iops || null,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get RDS instance daily metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve RDS instance daily metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getRDSInstanceHourlyMetrics(req, res) {
  try {
    let { db_identifier, date } = req.params;

    if (!db_identifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'db_identifier is required',
          code: 'MISSING_PARAMETER'
        }
      });
    }

    if (!date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'date is required',
          code: 'MISSING_PARAMETER'
        }
      });
    }

    date = normalizeToKolkataDate(date);

    if (!isValidDateFormat(date)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isDateInRetentionWindow(date)) {
      const { oldestDate, newestDate } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date must be within the last 30 days. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUT_OF_RANGE'
        }
      });
    }

    const metricsData = await getHourlyInstanceMetrics(db_identifier, date);

    const firstRecord = metricsData.length > 0 ? metricsData[0] : null;

    const metrics = metricsData.map(m => ({
      timestamp: m.timestamp,
      cpu: m.cpu,
      connections: m.connections,
      read_iops: m.read_iops,
      write_iops: m.write_iops,
      memory_utilization: m.memory_utilization,
      cost: m.cost,
      io_cost: m.io_cost,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        db_identifier: db_identifier,
        date: date,
        vcpu: firstRecord?.vcpu || null,
        memory_gb: firstRecord?.memory_gb || null,
        provisioned_iops: firstRecord?.provisioned_iops || null,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get RDS instance hourly metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve RDS instance hourly metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getAuroraInstanceDailyMetrics(req, res) {
  try {
    const { db_identifier } = req.params;

    if (!db_identifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'db_identifier is required',
          code: 'MISSING_PARAMETER'
        }
      });
    }

    const metricsData = await getDailyAuroraInstanceMetrics(db_identifier);

    if (!metricsData || metricsData.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No metrics found for the specified instance',
          code: 'NOT_FOUND'
        }
      });
    }

    const firstRecord = metricsData[0];

    const metrics = metricsData.map(m => ({
      date: m.date,
      cpu: m.cpu,
      connections: m.connections,
      read_iops: m.read_iops,
      write_iops: m.write_iops,
      memory_utilization: m.memory_utilization,
      cost: m.cost,
      io_cost: m.io_cost,
      turned_on_by_aws_console: m.turned_on_by_aws_console,
      turned_off_by_aws_console: m.turned_off_by_aws_console,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        db_identifier: db_identifier,
        vcpu: firstRecord.vcpu || null,
        memory_gb: firstRecord.memory_gb || null,
        read_iops: firstRecord.configured_read_iops || null,
        write_iops: firstRecord.configured_write_iops || null,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get Aurora instance daily metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve Aurora instance daily metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getAuroraInstanceHourlyMetrics(req, res) {
  try {
    let { db_identifier, date } = req.params;

    if (!db_identifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'db_identifier is required',
          code: 'MISSING_PARAMETER'
        }
      });
    }

    if (!date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'date is required',
          code: 'MISSING_PARAMETER'
        }
      });
    }

    date = normalizeToKolkataDate(date);

    if (!isValidDateFormat(date)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isDateInRetentionWindow(date)) {
      const { oldestDate, newestDate } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date must be within the last 30 days. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUT_OF_RANGE'
        }
      });
    }

    const metricsData = await getHourlyAuroraInstanceMetrics(db_identifier, date);

    const firstRecord = metricsData.length > 0 ? metricsData[0] : null;

    const metrics = metricsData.map(m => ({
      timestamp: m.timestamp,
      cpu: m.cpu,
      connections: m.connections,
      read_iops: m.read_iops,
      write_iops: m.write_iops,
      memory_utilization: m.memory_utilization,
      cost: m.cost,
      io_cost: m.io_cost,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        db_identifier: db_identifier,
        date: date,
        vcpu: firstRecord?.vcpu || null,
        memory_gb: firstRecord?.memory_gb || null,
        read_iops: firstRecord?.configured_read_iops || null,
        write_iops: firstRecord?.configured_write_iops || null,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get Aurora instance hourly metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve Aurora instance hourly metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getDocumentDBInstanceDailyMetrics(req, res) {
  try {
    const { db_identifier } = req.params;

    if (!db_identifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'db_identifier is required',
          code: 'MISSING_PARAMETER'
        }
      });
    }

    const metricsData = await getDailyAuroraInstanceMetrics(db_identifier);

    if (!metricsData || metricsData.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No metrics found for the specified instance',
          code: 'NOT_FOUND'
        }
      });
    }

    const firstRecord = metricsData[0];

    const metrics = metricsData.map(m => ({
      date: m.date,
      cpu: m.cpu,
      connections: m.connections,
      read_iops: m.read_iops,
      write_iops: m.write_iops,
      memory_utilization: m.memory_utilization,
      cost: m.cost,
      io_cost: m.io_cost,
      turned_on_by_aws_console: m.turned_on_by_aws_console,
      turned_off_by_aws_console: m.turned_off_by_aws_console,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        db_identifier: db_identifier,
        vcpu: firstRecord.vcpu || null,
        memory_gb: firstRecord.memory_gb || null,
        read_iops: firstRecord.configured_read_iops || null,
        write_iops: firstRecord.configured_write_iops || null,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get DocumentDB instance daily metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve DocumentDB instance daily metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getDocumentDBInstanceHourlyMetrics(req, res) {
  try {
    let { db_identifier, date } = req.params;

    if (!db_identifier) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'db_identifier is required',
          code: 'MISSING_PARAMETER'
        }
      });
    }

    if (!date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'date is required',
          code: 'MISSING_PARAMETER'
        }
      });
    }

    date = normalizeToKolkataDate(date);

    if (!isValidDateFormat(date)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isDateInRetentionWindow(date)) {
      const { oldestDate, newestDate } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date must be within the last 30 days. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUT_OF_RANGE'
        }
      });
    }

    const metricsData = await getHourlyAuroraInstanceMetrics(db_identifier, date);

    const firstRecord = metricsData.length > 0 ? metricsData[0] : null;

    const metrics = metricsData.map(m => ({
      timestamp: m.timestamp,
      cpu: m.cpu,
      connections: m.connections,
      read_iops: m.read_iops,
      write_iops: m.write_iops,
      memory_utilization: m.memory_utilization,
      cost: m.cost,
      io_cost: m.io_cost,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        db_identifier: db_identifier,
        date: date,
        vcpu: firstRecord?.vcpu || null,
        memory_gb: firstRecord?.memory_gb || null,
        read_iops: firstRecord?.configured_read_iops || null,
        write_iops: firstRecord?.configured_write_iops || null,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get DocumentDB instance hourly metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve DocumentDB instance hourly metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

module.exports = {
  getRDSAnalyticsSummaryController,
  getAuroraClusterAnalytics,
  getAuroraClusterMetrics: getAuroraClusterMetricsController,
  getAuroraInstanceMetricsHistoryController,
  getRDSInstanceAnalytics,
  getRDSInstanceMetricsHistoryController,
  getDocumentDBClusterAnalytics,
  getDocumentDBClusterMetrics: getDocumentDBClusterMetricsController,
  getDocumentDBInstanceMetricsHistoryController,
  getRDSInstanceDailyMetrics,
  getRDSInstanceHourlyMetrics,
  getAuroraInstanceDailyMetrics,
  getAuroraInstanceHourlyMetrics,
  getDocumentDBInstanceDailyMetrics,
  getDocumentDBInstanceHourlyMetrics
};