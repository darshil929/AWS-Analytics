const { AutoScalingClient, DescribeAutoScalingGroupsCommand } = require('@aws-sdk/client-auto-scaling');
const logger = require('../utils/logger');

const asgClient = new AutoScalingClient({ region: process.env.AWS_REGION || 'ap-south-1' });

async function getAllASGInstancesFromAWS() {
  try {
    const asgInstanceMap = {};
    let nextToken = null;

    do {
      const command = new DescribeAutoScalingGroupsCommand({
        NextToken: nextToken,
        MaxRecords: 100
      });

      const response = await asgClient.send(command);

      if (response.AutoScalingGroups) {
        for (const asg of response.AutoScalingGroups) {
          asgInstanceMap[asg.AutoScalingGroupName] = (asg.Instances || []).map(instance => ({
            instanceId: instance.InstanceId,
            lifecycleState: instance.LifecycleState
          }));
        }
      }

      nextToken = response.NextToken;
    } while (nextToken);

    return asgInstanceMap;
  } catch (error) {
    logger.error('Failed to get ASG instances from AWS', { error: error.message });
    throw error;
  }
}

async function getASGGroupInfo(asgName) {
  try {
    const command = new DescribeAutoScalingGroupsCommand({
      AutoScalingGroupNames: [asgName]
    });

    const response = await asgClient.send(command);

    if (!response.AutoScalingGroups || response.AutoScalingGroups.length === 0) {
      logger.warn(`ASG not found in AWS: ${asgName}`);
      return null;
    }

    const asg = response.AutoScalingGroups[0];

    return {
      asgName: asg.AutoScalingGroupName,
      desiredCapacity: asg.DesiredCapacity,
      minSize: asg.MinSize,
      maxSize: asg.MaxSize,
      instances: (asg.Instances || []).map(instance => ({
        instanceId: instance.InstanceId,
        lifecycleState: instance.LifecycleState
      }))
    };
  } catch (error) {
    logger.error(`Failed to get ASG group info from AWS: ${asgName}`, { error: error.message });
    throw error;
  }
}

module.exports = {
  getAllASGInstancesFromAWS,
  getASGGroupInfo
};
