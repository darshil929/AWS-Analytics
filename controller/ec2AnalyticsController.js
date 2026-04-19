const { 
  getInstanceMetricsByDateRange,
  getInstanceDailyMetricsHistory
} = require('../db/ec2AnalyticsRepository');
const {
  getHourlyMetricsByDate
} = require('../db/ec2HourlyAnalyticsRepository');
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

async function getEC2InstanceAnalytics(req, res) {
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
      const instanceId = metric.instance_id;
      
      if (!instanceMap[instanceId]) {
        instanceMap[instanceId] = {
          instance_id: metric.instance_id,
          instance_name: metric.instance_name,
          instance_type: metric.instance_type,
          os: metric.os,
          vcpu: metric.vcpu,
          memory_gib: metric.memory_gib,
          cpu_sum: 0,
          cpu_count: 0,
          total_cost: 0,
          active_dates: [],
          total_active_dates: 0
        };
      }
      
      instanceMap[instanceId].cpu_sum += parseFloat(metric.avg_cpu_utilization || 0);
      instanceMap[instanceId].cpu_count++;
      instanceMap[instanceId].total_cost += parseFloat(metric.approx_cost || 0);
      instanceMap[instanceId].active_dates.push({
        date: metric.date,
        turned_on_by_aws_console: metric.turned_on_by_aws_console,
        turned_off_by_aws_console: metric.turned_off_by_aws_console
      });
      instanceMap[instanceId].total_active_dates++;
    }

    const instances = Object.values(instanceMap).map(instance => ({
      instance_id: instance.instance_id,
      instance_name: instance.instance_name,
      instance_type: instance.instance_type,
      os: instance.os,
      vcpu: instance.vcpu,
      memory_gib: instance.memory_gib,
      avg_cpu_utilization: instance.cpu_count > 0 ? parseFloat((instance.cpu_sum / instance.cpu_count).toFixed(2)) : 0,
      total_cost: parseFloat(instance.total_cost.toFixed(4)),
      active_dates: instance.active_dates,
      total_active_dates: instance.total_active_dates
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
    logger.error('Failed to get EC2 instance analytics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve EC2 instance analytics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getEC2InstanceDailyMetrics(req, res) {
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
      vcpu: m.vcpu,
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
        metrics: metrics
      }
    });

  } catch (error) {
    logger.error('Failed to get EC2 instance daily metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve instance daily metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

async function getEC2InstanceHourlyMetrics(req, res) {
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
      vcpu: m.vcpu,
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
    logger.error('Failed to get EC2 instance hourly metrics', { error: error.message });
    return res.status(500).json({
      success: false,
      error: {
        message: 'Failed to retrieve instance hourly metrics',
        code: 'RETRIEVAL_ERROR'
      }
    });
  }
}

module.exports = {
  getEC2InstanceAnalytics,
  getEC2InstanceDailyMetrics,
  getEC2InstanceHourlyMetrics
};
