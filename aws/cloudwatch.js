const { CloudWatchClient, GetMetricStatisticsCommand, GetMetricDataCommand } = require('@aws-sdk/client-cloudwatch');
const logger = require('../utils/logger');

const cloudwatch = new CloudWatchClient({ region: process.env.AWS_REGION || 'us-east-1' });

class Semaphore {
  constructor(maxConcurrent = 5) {
    this.maxConcurrent = maxConcurrent;
    this.currentCount = 0;
    this.waitingQueue = [];
  }

  async acquire() {
    if (this.currentCount < this.maxConcurrent) {
      this.currentCount++;
      return;
    }
    return new Promise((resolve) => {
      this.waitingQueue.push(resolve);
    });
  }

  release() {
    this.currentCount--;
    if (this.waitingQueue.length > 0) {
      this.currentCount++;
      const next = this.waitingQueue.shift();
      next();
    }
  }
}

const semaphore = new Semaphore(5);

async function executeWithConcurrencyControl(fn, maxRetries = 3) {
  await semaphore.acquire();
  try {
    for (let i = 0; i < maxRetries; i++) {
      try {
        return await fn();
      } catch (error) {
        if (error.name === 'ThrottlingException' && i < maxRetries - 1) {
          const delay = Math.min(1000 * Math.pow(2, i), 10000);
          await new Promise(resolve => setTimeout(resolve, delay));
        } else {
          throw error;
        }
      }
    }
  } finally {
    semaphore.release();
  }
}

function buildMetricDataQuery(id, namespace, metricName, dimensions, period, stat = 'Average') {
  return {
    Id: id,
    MetricStat: {
      Metric: {
        Namespace: namespace,
        MetricName: metricName,
        Dimensions: dimensions
      },
      Period: period,
      Stat: stat
    },
    ReturnData: true
  };
}

async function executeMetricDataQuery(queries, startTime, endTime) {
  const params = {
    MetricDataQueries: queries,
    StartTime: new Date(startTime),
    EndTime: new Date(endTime)
  };

  const command = new GetMetricDataCommand(params);
  const response = await executeWithConcurrencyControl(() => cloudwatch.send(command));
  return response.MetricDataResults || [];
}

function extractMetricValue(results, queryId, defaultValue = 0) {
  const result = results.find(r => r.Id === queryId);
  if (!result || !result.Values || result.Values.length === 0) {
    return defaultValue;
  }
  return result.Values[0];
}

async function getServiceCPUUtilization(clusterName, serviceName) {
  try {
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - 60 * 60 * 1000);

    const params = {
      Namespace: 'AWS/ECS',
      MetricName: 'CPUUtilization',
      Dimensions: [
        {
          Name: 'ClusterName',
          Value: clusterName
        },
        {
          Name: 'ServiceName',
          Value: serviceName
        }
      ],
      StartTime: new Date(startTime.toISOString()),
      EndTime: new Date(endTime.toISOString()),
      Period: 3600,
      Statistics: ['Average']
    };

    const command = new GetMetricStatisticsCommand(params);
    const response = await executeWithConcurrencyControl(() => cloudwatch.send(command));

    if (!response.Datapoints || response.Datapoints.length === 0) {
      logger.info(`No CPU metrics found for service: ${serviceName}`);
      return 0;
    }

    const datapoint = response.Datapoints[0];
    if (datapoint.Average === undefined || datapoint.Average === null) {
      return 0;
    }

    const cpuUtilization = parseFloat(datapoint.Average.toFixed(2));
    
    if (cpuUtilization < 0 || cpuUtilization > 100) {
      logger.error(`Invalid CPU utilization value: ${cpuUtilization} for service: ${serviceName}`);
      return 0;
    }

    return cpuUtilization;
  } catch (error) {
    logger.error(`Failed to get CPU utilization for service: ${serviceName}`, { error: error.message });
    return 0;
  }
}

async function getServiceMemoryUtilization(clusterName, serviceName) {
  try {
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - 60 * 60 * 1000);

    const params = {
      Namespace: 'AWS/ECS',
      MetricName: 'MemoryUtilization',
      Dimensions: [
        {
          Name: 'ClusterName',
          Value: clusterName
        },
        {
          Name: 'ServiceName',
          Value: serviceName
        }
      ],
      StartTime: new Date(startTime.toISOString()),
      EndTime: new Date(endTime.toISOString()),
      Period: 3600,
      Statistics: ['Average']
    };

    const command = new GetMetricStatisticsCommand(params);
    const response = await executeWithConcurrencyControl(() => cloudwatch.send(command));

    if (!response.Datapoints || response.Datapoints.length === 0) {
      logger.info(`No memory metrics found for service: ${serviceName}`);
      return 0;
    }

    const datapoint = response.Datapoints[0];
    if (datapoint.Average === undefined || datapoint.Average === null) {
      return 0;
    }

    const memoryUtilization = parseFloat(datapoint.Average.toFixed(2));
    
    if (memoryUtilization < 0 || memoryUtilization > 100) {
      logger.error(`Invalid memory utilization value: ${memoryUtilization} for service: ${serviceName}`);
      return 0;
    }

    return memoryUtilization;
  } catch (error) {
    logger.error(`Failed to get memory utilization for service: ${serviceName}`, { error: error.message });
    return 0;
  }
}

async function getServiceMetricsForPeriod(clusterName, serviceName, startTime, endTime) {
  try {
    const period = Math.floor((new Date(endTime) - new Date(startTime)) / 1000);

    const dimensions = [
      {
        Name: 'ClusterName',
        Value: clusterName
      },
      {
        Name: 'ServiceName',
        Value: serviceName
      }
    ];

    const queries = [
      buildMetricDataQuery('cpu', 'AWS/ECS', 'CPUUtilization', dimensions, period, 'Average'),
      buildMetricDataQuery('memory', 'AWS/ECS', 'MemoryUtilization', dimensions, period, 'Average')
    ];

    const results = await executeMetricDataQuery(queries, startTime, endTime);

    let cpuUtilization = extractMetricValue(results, 'cpu', 0);
    if (cpuUtilization !== 0) {
      cpuUtilization = parseFloat(cpuUtilization.toFixed(2));
      if (cpuUtilization < 0 || cpuUtilization > 100) {
        logger.warn(`Invalid CPU value: ${cpuUtilization} for service: ${serviceName}`);
        cpuUtilization = 0;
      }
    }

    let memoryUtilization = extractMetricValue(results, 'memory', 0);
    if (memoryUtilization !== 0) {
      memoryUtilization = parseFloat(memoryUtilization.toFixed(2));
      if (memoryUtilization < 0 || memoryUtilization > 100) {
        logger.warn(`Invalid memory value: ${memoryUtilization} for service: ${serviceName}`);
        memoryUtilization = 0;
      }
    }

    return {
      cpu: cpuUtilization,
      memory: memoryUtilization
    };

  } catch (error) {
    logger.error(`Failed to get metrics for service: ${serviceName}`, { 
      error: error.message,
      startTime,
      endTime
    });
    return {
      cpu: 0,
      memory: 0
    };
  }
}

async function getInstanceMetricsForPeriod(instanceId, startTime, endTime) {
  try {
    const period = Math.floor((new Date(endTime) - new Date(startTime)) / 1000);

    const cpuParams = {
      Namespace: 'AWS/EC2',
      MetricName: 'CPUUtilization',
      Dimensions: [
        {
          Name: 'InstanceId',
          Value: instanceId
        }
      ],
      StartTime: new Date(startTime),
      EndTime: new Date(endTime),
      Period: period,
      Statistics: ['Average']
    };

    const cpuCommand = new GetMetricStatisticsCommand(cpuParams);

    const cpuResponse = await executeWithConcurrencyControl(() => cloudwatch.send(cpuCommand));

    let cpuUtilization = 0;
    if (cpuResponse.Datapoints && cpuResponse.Datapoints.length > 0) {
      const cpuDatapoint = cpuResponse.Datapoints[0];
      if (cpuDatapoint.Average !== undefined && cpuDatapoint.Average !== null) {
        cpuUtilization = parseFloat(cpuDatapoint.Average.toFixed(2));
        if (cpuUtilization < 0 || cpuUtilization > 100) {
          logger.warn(`Invalid CPU value: ${cpuUtilization} for instance: ${instanceId}`);
          cpuUtilization = 0;
        }
      }
    }

    return {
      cpu: cpuUtilization
    };

  } catch (error) {
    logger.error(`Failed to get metrics for instance: ${instanceId}`, { 
      error: error.message,
      startTime,
      endTime
    });
    return {
      cpu: 0
    };
  }
}

async function getRDSFreeStorageSpace(dbIdentifier) {
  try {
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - 60 * 60 * 1000);

    const params = {
      Namespace: 'AWS/RDS',
      MetricName: 'FreeStorageSpace',
      Dimensions: [
        {
          Name: 'DBInstanceIdentifier',
          Value: dbIdentifier
        }
      ],
      StartTime: new Date(startTime.toISOString()),
      EndTime: new Date(endTime.toISOString()),
      Period: 3600,
      Statistics: ['Average']
    };

    const command = new GetMetricStatisticsCommand(params);
    const response = await executeWithConcurrencyControl(() => cloudwatch.send(command));

    if (!response.Datapoints || response.Datapoints.length === 0) {
      logger.info(`No storage metrics found for DB instance: ${dbIdentifier}`);
      return 0;
    }

    const datapoint = response.Datapoints[0];
    if (datapoint.Average === undefined || datapoint.Average === null) {
      return 0;
    }

    const freeStorageBytes = datapoint.Average;
    const freeStorageGB = parseFloat((freeStorageBytes / (1024 * 1024 * 1024)).toFixed(2));

    return freeStorageGB;
  } catch (error) {
    logger.error(`Failed to get free storage for DB instance: ${dbIdentifier}`, { error: error.message });
    return 0;
  }
}

async function getAuroraVolumeBytes(clusterIdentifier) {
  try {
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - 60 * 60 * 1000);

    const params = {
      Namespace: 'AWS/RDS',
      MetricName: 'VolumeBytesUsed',
      Dimensions: [
        {
          Name: 'DBClusterIdentifier',
          Value: clusterIdentifier
        }
      ],
      StartTime: new Date(startTime.toISOString()),
      EndTime: new Date(endTime.toISOString()),
      Period: 3600,
      Statistics: ['Average']
    };

    const command = new GetMetricStatisticsCommand(params);
    const response = await executeWithConcurrencyControl(() => cloudwatch.send(command));

    if (!response.Datapoints || response.Datapoints.length === 0) {
      logger.info(`No volume metrics found for Aurora cluster: ${clusterIdentifier}`);
      return 0;
    }

    const datapoint = response.Datapoints[0];
    if (datapoint.Average === undefined || datapoint.Average === null) {
      return 0;
    }

    const volumeBytes = datapoint.Average;
    const volumeGB = parseFloat((volumeBytes / (1024 * 1024 * 1024)).toFixed(2));

    return volumeGB;
  } catch (error) {
    logger.error(`Failed to get volume bytes for Aurora cluster: ${clusterIdentifier}`, { error: error.message });
    return 0;
  }
}

async function getDocumentDBVolumeBytes(clusterIdentifier) {
  try {
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - 60 * 60 * 1000);

    const params = {
      Namespace: 'AWS/DocDB',
      MetricName: 'VolumeBytesUsed',
      Dimensions: [
        {
          Name: 'DBClusterIdentifier',
          Value: clusterIdentifier
        }
      ],
      StartTime: new Date(startTime.toISOString()),
      EndTime: new Date(endTime.toISOString()),
      Period: 3600,
      Statistics: ['Average']
    };

    const command = new GetMetricStatisticsCommand(params);
    const response = await executeWithConcurrencyControl(() => cloudwatch.send(command));

    if (!response.Datapoints || response.Datapoints.length === 0) {
      logger.info(`No volume metrics found for DocumentDB cluster: ${clusterIdentifier}`);
      return 0;
    }

    const datapoint = response.Datapoints[0];
    if (datapoint.Average === undefined || datapoint.Average === null) {
      return 0;
    }

    const volumeBytes = datapoint.Average;
    const volumeGB = parseFloat((volumeBytes / (1024 * 1024 * 1024)).toFixed(2));

    return volumeGB;
  } catch (error) {
    logger.error(`Failed to get volume bytes for DocumentDB cluster: ${clusterIdentifier}`, { error: error.message });
    return 0;
  }
}

async function getRDSMetricsForPeriod(dbIdentifier, startTime, endTime, isCluster = false) {
  try {
    const period = Math.floor((new Date(endTime) - new Date(startTime)) / 1000);
    const dimensionName = isCluster ? 'DBClusterIdentifier' : 'DBInstanceIdentifier';

    const dimensions = [
      {
        Name: dimensionName,
        Value: dbIdentifier
      }
    ];

    const queries = [
      buildMetricDataQuery('cpu', 'AWS/RDS', 'CPUUtilization', dimensions, period, 'Average'),
      buildMetricDataQuery('connections', 'AWS/RDS', 'DatabaseConnections', dimensions, period, 'Average'),
      buildMetricDataQuery('readiops', 'AWS/RDS', 'ReadIOPS', dimensions, period, 'Average'),
      buildMetricDataQuery('writeiops', 'AWS/RDS', 'WriteIOPS', dimensions, period, 'Average'),
      buildMetricDataQuery('freeablememory', 'AWS/RDS', 'FreeableMemory', dimensions, period, 'Average')
    ];

    const results = await executeMetricDataQuery(queries, startTime, endTime);

    let cpuUtilization = extractMetricValue(results, 'cpu', 0);
    if (cpuUtilization !== 0) {
      cpuUtilization = parseFloat(cpuUtilization.toFixed(2));
      if (cpuUtilization < 0 || cpuUtilization > 100) {
        logger.warn(`Invalid CPU value: ${cpuUtilization} for RDS: ${dbIdentifier}`);
        cpuUtilization = 0;
      }
    }

    let connections = extractMetricValue(results, 'connections', 0);
    if (connections !== 0) {
      connections = Math.round(connections);
      if (connections < 0) {
        logger.warn(`Invalid connections value: ${connections} for RDS: ${dbIdentifier}`);
        connections = 0;
      }
    }

    let readIOPS = extractMetricValue(results, 'readiops', 0);
    if (readIOPS !== 0) {
      readIOPS = parseFloat(readIOPS.toFixed(2));
      if (readIOPS < 0) {
        logger.warn(`Invalid read IOPS value: ${readIOPS} for RDS: ${dbIdentifier}`);
        readIOPS = 0;
      }
    }

    let writeIOPS = extractMetricValue(results, 'writeiops', 0);
    if (writeIOPS !== 0) {
      writeIOPS = parseFloat(writeIOPS.toFixed(2));
      if (writeIOPS < 0) {
        logger.warn(`Invalid write IOPS value: ${writeIOPS} for RDS: ${dbIdentifier}`);
        writeIOPS = 0;
      }
    }

    let freeableMemory = null;
    const freeableMemoryValue = extractMetricValue(results, 'freeablememory', null);
    if (freeableMemoryValue !== null) {
      freeableMemory = parseFloat(freeableMemoryValue);
      if (freeableMemory < 0) {
        logger.warn(`Invalid freeable memory value: ${freeableMemory} for RDS: ${dbIdentifier}`);
        freeableMemory = null;
      }
    }

    return {
      cpu: cpuUtilization,
      connections: connections,
      read_iops: readIOPS,
      write_iops: writeIOPS,
      freeable_memory: freeableMemory
    };

  } catch (error) {
    logger.error(`Failed to get metrics for RDS: ${dbIdentifier}`, { 
      error: error.message,
      startTime,
      endTime
    });
    return {
      cpu: 0,
      connections: 0,
      read_iops: 0,
      write_iops: 0
    };
  }
}

async function getAuroraClusterIOPS(clusterIdentifier) {
  try {
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - 60 * 60 * 1000);

    const dimensions = [
      {
        Name: 'DBClusterIdentifier',
        Value: clusterIdentifier
      }
    ];

    const queries = [
      buildMetricDataQuery('readiops', 'AWS/RDS', 'VolumeReadIOPs', dimensions, 3600, 'Average'),
      buildMetricDataQuery('writeiops', 'AWS/RDS', 'VolumeWriteIOPs', dimensions, 3600, 'Average')
    ];

    const results = await executeMetricDataQuery(queries, startTime.toISOString(), endTime.toISOString());

    let readIOPS = extractMetricValue(results, 'readiops', 0);
    if (readIOPS !== 0) {
      readIOPS = parseFloat(readIOPS.toFixed(2));
      if (readIOPS < 0) {
        readIOPS = 0;
      }
    }

    let writeIOPS = extractMetricValue(results, 'writeiops', 0);
    if (writeIOPS !== 0) {
      writeIOPS = parseFloat(writeIOPS.toFixed(2));
      if (writeIOPS < 0) {
        writeIOPS = 0;
      }
    }

    const totalIOPS = parseFloat((readIOPS + writeIOPS).toFixed(2));

    return {
      read: readIOPS,
      write: writeIOPS,
      total: totalIOPS
    };
  } catch (error) {
    logger.error(`Failed to get IOPS for Aurora cluster: ${clusterIdentifier}`, { error: error.message });
    return {
      read: 0,
      write: 0,
      total: 0
    };
  }
}

async function getDocumentDBClusterIOPS(clusterIdentifier) {
  try {
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - 60 * 60 * 1000);

    const dimensions = [
      {
        Name: 'DBClusterIdentifier',
        Value: clusterIdentifier
      }
    ];

    const queries = [
      buildMetricDataQuery('readiops', 'AWS/DocDB', 'ReadIOPS', dimensions, 3600, 'Average'),
      buildMetricDataQuery('writeiops', 'AWS/DocDB', 'WriteIOPS', dimensions, 3600, 'Average')
    ];

    const results = await executeMetricDataQuery(queries, startTime.toISOString(), endTime.toISOString());

    let readIOPS = extractMetricValue(results, 'readiops', 0);
    if (readIOPS !== 0) {
      readIOPS = parseFloat(readIOPS.toFixed(2));
      if (readIOPS < 0) {
        readIOPS = 0;
      }
    }

    let writeIOPS = extractMetricValue(results, 'writeiops', 0);
    if (writeIOPS !== 0) {
      writeIOPS = parseFloat(writeIOPS.toFixed(2));
      if (writeIOPS < 0) {
        writeIOPS = 0;
      }
    }

    const totalIOPS = parseFloat((readIOPS + writeIOPS).toFixed(2));

    return {
      read: readIOPS,
      write: writeIOPS,
      total: totalIOPS
    };
  } catch (error) {
    logger.error(`Failed to get IOPS for DocumentDB cluster: ${clusterIdentifier}`, { error: error.message });
    return {
      read: 0,
      write: 0,
      total: 0
    };
  }
}

async function getRDSInstanceIOPS(instanceIdentifier) {
  try {
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - 60 * 60 * 1000);

    const dimensions = [
      {
        Name: 'DBInstanceIdentifier',
        Value: instanceIdentifier
      }
    ];

    const queries = [
      buildMetricDataQuery('readiops', 'AWS/RDS', 'ReadIOPS', dimensions, 3600, 'Average'),
      buildMetricDataQuery('writeiops', 'AWS/RDS', 'WriteIOPS', dimensions, 3600, 'Average')
    ];

    const results = await executeMetricDataQuery(queries, startTime.toISOString(), endTime.toISOString());

    let readIOPS = extractMetricValue(results, 'readiops', 0);
    if (readIOPS !== 0) {
      readIOPS = parseFloat(readIOPS.toFixed(2));
      if (readIOPS < 0) {
        readIOPS = 0;
      }
    }

    let writeIOPS = extractMetricValue(results, 'writeiops', 0);
    if (writeIOPS !== 0) {
      writeIOPS = parseFloat(writeIOPS.toFixed(2));
      if (writeIOPS < 0) {
        writeIOPS = 0;
      }
    }

    const totalIOPS = parseFloat((readIOPS + writeIOPS).toFixed(2));

    return {
      read: readIOPS,
      write: writeIOPS,
      total: totalIOPS
    };
  } catch (error) {
    logger.error(`Failed to get IOPS for RDS instance: ${instanceIdentifier}`, { error: error.message });
    return {
      read: 0,
      write: 0,
      total: 0
    };
  }
}

async function getDocumentDBInstanceIOPS(instanceIdentifier) {
  try {
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - 60 * 60 * 1000);

    const dimensions = [
      {
        Name: 'DBInstanceIdentifier',
        Value: instanceIdentifier
      }
    ];

    const queries = [
      buildMetricDataQuery('readiops', 'AWS/DocDB', 'ReadIOPS', dimensions, 3600, 'Average'),
      buildMetricDataQuery('writeiops', 'AWS/DocDB', 'WriteIOPS', dimensions, 3600, 'Average')
    ];

    const results = await executeMetricDataQuery(queries, startTime.toISOString(), endTime.toISOString());

    let readIOPS = extractMetricValue(results, 'readiops', 0);
    if (readIOPS !== 0) {
      readIOPS = parseFloat(readIOPS.toFixed(2));
      if (readIOPS < 0) {
        readIOPS = 0;
      }
    }

    let writeIOPS = extractMetricValue(results, 'writeiops', 0);
    if (writeIOPS !== 0) {
      writeIOPS = parseFloat(writeIOPS.toFixed(2));
      if (writeIOPS < 0) {
        writeIOPS = 0;
      }
    }

    const totalIOPS = parseFloat((readIOPS + writeIOPS).toFixed(2));

    return {
      read: readIOPS,
      write: writeIOPS,
      total: totalIOPS
    };
  } catch (error) {
    logger.error(`Failed to get IOPS for DocumentDB instance: ${instanceIdentifier}`, { error: error.message });
    return {
      read: 0,
      write: 0,
      total: 0
    };
  }
}

async function getTargetGroupMetrics(loadBalancerArnSuffix, targetGroupArnSuffix, startTime, endTime) {
  try {
    const period = Math.floor((new Date(endTime) - new Date(startTime)) / 1000);

    const dimensions = [
      {
        Name: 'LoadBalancer',
        Value: loadBalancerArnSuffix
      },
      {
        Name: 'TargetGroup',
        Value: targetGroupArnSuffix
      }
    ];

    const queries = [
      buildMetricDataQuery('requestcount', 'AWS/ApplicationELB', 'RequestCount', dimensions, period, 'Sum'),
      buildMetricDataQuery('http2xx', 'AWS/ApplicationELB', 'HTTPCode_Target_2XX_Count', dimensions, period, 'Sum'),
      buildMetricDataQuery('http4xx', 'AWS/ApplicationELB', 'HTTPCode_Target_4XX_Count', dimensions, period, 'Sum'),
      buildMetricDataQuery('http5xx', 'AWS/ApplicationELB', 'HTTPCode_Target_5XX_Count', dimensions, period, 'Sum')
    ];

    const results = await executeMetricDataQuery(queries, startTime, endTime);

    const requestCount = extractMetricValue(results, 'requestcount', null);
    const http2xxCount = extractMetricValue(results, 'http2xx', null);
    const http4xxCount = extractMetricValue(results, 'http4xx', null);
    const http5xxCount = extractMetricValue(results, 'http5xx', null);

    return {
      request_count: requestCount !== null ? Math.round(requestCount) : null,
      http_2xx_count: http2xxCount !== null ? Math.round(http2xxCount) : null,
      http_4xx_count: http4xxCount !== null ? Math.round(http4xxCount) : null,
      http_5xx_count: http5xxCount !== null ? Math.round(http5xxCount) : null
    };

  } catch (error) {
    logger.error(`Failed to get target group metrics`, { 
      error: error.message,
      loadBalancerArnSuffix,
      targetGroupArnSuffix,
      startTime,
      endTime
    });
    return {
      request_count: null,
      http_2xx_count: null,
      http_4xx_count: null,
      http_5xx_count: null
    };
  }
}

module.exports = {
  getServiceCPUUtilization,
  getServiceMemoryUtilization,
  getServiceMetricsForPeriod,
  getInstanceMetricsForPeriod,
  getRDSFreeStorageSpace,
  getAuroraVolumeBytes,
  getDocumentDBVolumeBytes,
  getRDSMetricsForPeriod,
  getAuroraClusterIOPS,
  getDocumentDBClusterIOPS,
  getRDSInstanceIOPS,
  getDocumentDBInstanceIOPS,
  getTargetGroupMetrics
};
