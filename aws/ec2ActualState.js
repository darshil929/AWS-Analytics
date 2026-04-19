const { EC2Client, DescribeInstancesCommand, DescribeVolumesCommand } = require('@aws-sdk/client-ec2');
const logger = require('../utils/logger');
const { pool } = require('../config/db');

const ec2 = new EC2Client({ region: process.env.AWS_REGION || 'us-east-1' });

async function getAllEC2InstancesFromAWS() {
  try {
    const instances = [];
    let nextToken = null;

    do {
      const command = new DescribeInstancesCommand({
        NextToken: nextToken
      });

      const response = await ec2.send(command);

      if (response.Reservations) {
        for (const reservation of response.Reservations) {
          if (reservation.Instances) {
            for (const instance of reservation.Instances) {
              instances.push(instance.InstanceId);
            }
          }
        }
      }

      nextToken = response.NextToken;
    } while (nextToken);

    return instances;
  } catch (error) {
    logger.error('Failed to get EC2 instances from AWS', { error: error.message });
    throw error;
  }
}

async function getInstanceActualState(instanceId) {
  try {
    const command = new DescribeInstancesCommand({
      InstanceIds: [instanceId]
    });

    const response = await ec2.send(command);

    if (!response.Reservations || response.Reservations.length === 0) {
      logger.warn(`Instance not found in AWS: ${instanceId}`);
      return null;
    }

    const instance = response.Reservations[0].Instances[0];

    let instanceName = instanceId;
    if (instance.Tags) {
      const nameTag = instance.Tags.find(tag => tag.Key === 'Name');
      if (nameTag && nameTag.Value) {
        instanceName = nameTag.Value;
      }
    }

    return {
      instanceId: instance.InstanceId,
      instanceName: instanceName,
      instanceType: instance.InstanceType,
      state: instance.State.Name
    };
  } catch (error) {
    logger.error(`Failed to get instance details from AWS: ${instanceId}`, { error: error.message });
    throw error;
  }
}

async function batchGetInstancePlatforms(instanceIds) {
  const platformMap = {};

  if (!instanceIds || instanceIds.length === 0) {
    return platformMap;
  }

  const BATCH_SIZE = 100;
  
  for (let i = 0; i < instanceIds.length; i += BATCH_SIZE) {
    const batch = instanceIds.slice(i, i + BATCH_SIZE);
    
    try {
      const command = new DescribeInstancesCommand({
        InstanceIds: batch
      });

      const response = await ec2.send(command);

      if (response.Reservations) {
        for (const reservation of response.Reservations) {
          if (reservation.Instances) {
            for (const instance of reservation.Instances) {
              const os = instance.Platform && instance.Platform.toLowerCase() === 'windows'
                ? 'Windows'
                : 'Linux';
              platformMap[instance.InstanceId] = os;
            }
          }
        }
      }
    } catch (error) {
      logger.error('Failed to batch get instance platforms', { error: error.message, batch_size: batch.length });
      throw error;
    }
  }

  return platformMap;
}

async function batchGetInstanceMetadata(instanceIds) {
  const metadataMap = {};

  if (!instanceIds || instanceIds.length === 0) {
    return metadataMap;
  }

  const BATCH_SIZE = 100;
  
  for (let i = 0; i < instanceIds.length; i += BATCH_SIZE) {
    const batch = instanceIds.slice(i, i + BATCH_SIZE);
    
    try {
      const command = new DescribeInstancesCommand({
        InstanceIds: batch
      });

      const response = await ec2.send(command);

      if (response.Reservations) {
        for (const reservation of response.Reservations) {
          if (reservation.Instances) {
            for (const instance of reservation.Instances) {
              const platform = instance.Platform && instance.Platform.toLowerCase() === 'windows'
                ? 'Windows'
                : 'Linux';

              let instanceName = instance.InstanceId;
              let isAsgInstance = false;

              if (instance.Tags) {
                const nameTag = instance.Tags.find(tag => tag.Key === 'Name');
                if (nameTag && nameTag.Value) {
                  instanceName = nameTag.Value;
                }

                const asgTag = instance.Tags.find(tag => tag.Key === 'aws:autoscaling:groupName');
                if (asgTag) {
                  isAsgInstance = true;
                }
              }

              metadataMap[instance.InstanceId] = {
                platform: platform,
                instance_name: instanceName,
                is_asg_instance: isAsgInstance
              };
            }
          }
        }
      }
    } catch (error) {
      logger.error('Failed to batch get instance metadata', { error: error.message, batch_size: batch.length });
      throw error;
    }
  }

  return metadataMap;
}

async function batchGetAttachedVolumes(instanceIds) {
  const volumesMap = {};

  if (!instanceIds || instanceIds.length === 0) {
    return volumesMap;
  }

  const BATCH_SIZE = 100;
  
  for (let i = 0; i < instanceIds.length; i += BATCH_SIZE) {
    const batch = instanceIds.slice(i, i + BATCH_SIZE);
    
    try {
      const command = new DescribeVolumesCommand({
        Filters: [
          {
            Name: 'attachment.instance-id',
            Values: batch
          }
        ]
      });

      const response = await ec2.send(command);

      if (response.Volumes) {
        for (const volume of response.Volumes) {
          if (volume.Attachments) {
            for (const attachment of volume.Attachments) {
              const instanceId = attachment.InstanceId;
              if (!volumesMap[instanceId]) {
                volumesMap[instanceId] = [];
              }
              volumesMap[instanceId].push({
                volume_type: volume.VolumeType,
                size_gb: volume.Size,
                iops: volume.Iops || null,
                throughput_mbps: volume.Throughput || null
              });
            }
          }
        }
      }
    } catch (error) {
      logger.error('Failed to batch get attached volumes', { error: error.message, batch_size: batch.length });
      throw error;
    }
  }

  return volumesMap;
}

async function getInstanceSpecs(instanceType, region, os) {
  const query = `
    SELECT vcpus, memory_gib
    FROM pricing_ec2.instance_types
    WHERE instance_type = $1 AND region = $2 AND os = $3;
  `;

  const client = await pool.connect();
  try {
    const result = await client.query(query, [instanceType, region, os]);
    return result.rows[0] || { vcpus: null, memory_gib: null };
  } catch (error) {
    logger.error(`Failed to get instance specs: ${instanceType}`, { error: error.message });
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  getAllEC2InstancesFromAWS,
  getInstanceActualState,
  batchGetInstancePlatforms,
  batchGetInstanceMetadata,
  batchGetAttachedVolumes,
  getInstanceSpecs
};
