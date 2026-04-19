const {
  getGroupAnalyticsByDateRange,
  getGroupMetrics,
  getInstanceDailyMetricsHistory
} = require('../db/asgAnalyticsRepository');
const {
  getHourlyMetricsByDate
} = require('../db/asgHourlyAnalyticsRepository');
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

async function getASGGroupAnalytics(req, res) {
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

    const groups = await getGroupAnalyticsByDateRange(from_date, to_date);

    const result = groups.map(group => ({
      asg_name: group.asg_name,
      desired_capacity: group.desired_capacity ? parseInt(group.desired_capacity) : null,
      min_size: group.min_size ? parseInt(group.min_size) : null,
      max_size: group.max_size ? parseInt(group.max_size) : null,
      max_total_instances: group.max_total_instances ? parseInt(group.max_total_instances) : 0,
      max_running_instances: group.max_running_instances ? parseInt(group.max_running_instances) : 0,
      avg_cpu_utilization: group.avg_cpu_utilization ? parseFloat(parseFloat(group.avg_cpu_utilization).toFixed(2)) : 0,
      total_cost: group.total_cost ? parseFloat(parseFloat(group.total_cost).toFixed(4)) : 0,
      active_days: group.active_days ? parseInt(group.active_days) : 0,
      turned_on_by_aws_console: group.turned_on_by_aws_console || false
    }));

    return res.status(200).json({
      success: true,
      data: {
        from_date: from_date,
        to_date: to_date,
        groups: result,
        total_groups: result.length
      }
    });

  } catch (error) {
    logger.error('Failed to get ASG group analytics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve ASG group analytics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getASGGroupMetrics(req, res) {
  try {
    const { asg_name } = req.params;
    let { from_date, to_date } = req.params;

    if (!asg_name) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'asg_name is required',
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

    const { groupInfo, groupAvgMetrics, instances } = await getGroupMetrics(asg_name, from_date, to_date);

    if (!groupInfo && instances.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No metrics found for the specified ASG',
          code: 'NOT_FOUND'
        }
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        asg_name: asg_name,
        from_date: from_date,
        to_date: to_date,
        group_info: groupInfo ? {
          desired_capacity: groupInfo.desired_capacity ? parseInt(groupInfo.desired_capacity) : null,
          min_size: groupInfo.min_size ? parseInt(groupInfo.min_size) : null,
          max_size: groupInfo.max_size ? parseInt(groupInfo.max_size) : null,
          instance_count: groupInfo.instance_count ? parseInt(groupInfo.instance_count) : null
        } : null,
        avg_cpu_utilization: groupAvgMetrics?.avg_cpu_utilization
          ? parseFloat(parseFloat(groupAvgMetrics.avg_cpu_utilization).toFixed(2))
          : 0,
        total_cost: groupAvgMetrics?.total_cost
          ? parseFloat(parseFloat(groupAvgMetrics.total_cost).toFixed(4))
          : 0,
        instances: instances.map(inst => ({
          instance_id: inst.instance_id,
          instance_name: inst.instance_name,
          instance_type: inst.instance_type,
          os: inst.os,
          vcpus: inst.vcpus,
          memory_gib: inst.memory_gib,
          avg_cpu_utilization: inst.avg_cpu_utilization
            ? parseFloat(parseFloat(inst.avg_cpu_utilization).toFixed(2))
            : 0,
          days_active: inst.days_active ? parseInt(inst.days_active) : 0,
          daily_metrics: inst.daily_metrics || []
        })),
        total_instances: instances.length
      }
    });

  } catch (error) {
    logger.error('Failed to get ASG group metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve ASG group metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getASGInstanceDailyMetrics(req, res) {
  try {
    const { instance_id } = req.params;

    if (!instance_id) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'instance_id is required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    const metricsData = await getInstanceDailyMetricsHistory(instance_id);

    if (!metricsData || metricsData.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No daily metrics found for the specified instance',
          code: 'NOT_FOUND'
        }
      });
    }

    const instanceInfo = metricsData[0];
    const metrics = metricsData.map(m => ({
      date: m.date,
      avg_cpu_utilization: m.avg_cpu_utilization,
      vcpus: m.vcpus,
      approx_cost: m.approx_cost,
      turned_on_by_aws_console: m.turned_on_by_aws_console,
      turned_off_by_aws_console: m.turned_off_by_aws_console,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        instance_id: instanceInfo.instance_id,
        instance_name: instanceInfo.instance_name,
        instance_type: instanceInfo.instance_type,
        os: instanceInfo.os,
        memory_gib: instanceInfo.memory_gib,
        asg_name: instanceInfo.asg_name,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get ASG instance daily metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve ASG instance daily metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getASGInstanceHourlyMetrics(req, res) {
  try {
    const { instance_id, date } = req.params;

    if (!instance_id) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'instance_id is required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    if (!date) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'date is required',
          code: 'MISSING_PARAMETERS'
        }
      });
    }

    const normalizedDate = normalizeToKolkataDate(date);

    if (!normalizedDate || !isValidDateFormat(normalizedDate)) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Invalid date format. Use YYYY-MM-DD',
          code: 'INVALID_DATE_FORMAT'
        }
      });
    }

    if (!isDateInRetentionWindow(normalizedDate)) {
      const { oldestDate, newestDate, retentionDays } = getRetentionWindow();
      return res.status(400).json({
        success: false,
        error: {
          message: `Date outside retention window. Available data: ${oldestDate} to ${newestDate}`,
          code: 'DATE_OUTSIDE_RETENTION',
          retention_window: {
            oldest_date: oldestDate,
            newest_date: newestDate,
            retention_days: retentionDays
          }
        }
      });
    }

    const metricsData = await getHourlyMetricsByDate(instance_id, normalizedDate);

    if (!metricsData || metricsData.length === 0) {
      return res.status(404).json({
        success: false,
        error: {
          message: 'No hourly metrics found for the specified instance and date',
          code: 'NOT_FOUND'
        }
      });
    }

    const instanceInfo = metricsData[0];
    const metrics = metricsData.map(m => ({
      metric_timestamp: m.metric_timestamp,
      avg_cpu_utilization: m.avg_cpu_utilization,
      vcpus: m.vcpus,
      approx_cost: m.approx_cost,
      actual_status: m.actual_status
    }));

    return res.status(200).json({
      success: true,
      data: {
        instance_id: instanceInfo.instance_id,
        instance_name: instanceInfo.instance_name,
        instance_type: instanceInfo.instance_type,
        date: normalizedDate,
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get ASG instance hourly metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve ASG instance hourly metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

module.exports = {
  getASGGroupAnalytics,
  getASGGroupMetrics,
  getASGInstanceDailyMetrics,
  getASGInstanceHourlyMetrics
};
