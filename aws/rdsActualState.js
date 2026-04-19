const { RDSClient, DescribeDBInstancesCommand, DescribeDBClustersCommand } = require('@aws-sdk/client-rds');
const logger = require('../utils/logger');

const rds = new RDSClient({ region: process.env.AWS_REGION || 'us-east-1' });

async function getAllRDSInstancesFromAWS() {
  try {
    const instances = [];
    let marker = null;

    do {
      const command = new DescribeDBInstancesCommand({
        Marker: marker
      });

      const response = await rds.send(command);

      if (response.DBInstances) {
        for (const instance of response.DBInstances) {
          instances.push(instance.DBInstanceIdentifier);
        }
      }

      marker = response.Marker;
    } while (marker);

    return instances;
  } catch (error) {
    logger.error('Failed to get RDS instances from AWS', { error: error.message });
    throw error;
  }
}

async function getRDSInstanceActualState(dbIdentifier) {
  try {
    const command = new DescribeDBInstancesCommand({
      DBInstanceIdentifier: dbIdentifier
    });

    const response = await rds.send(command);

    if (!response.DBInstances || response.DBInstances.length === 0) {
      logger.warn(`RDS instance not found in AWS: ${dbIdentifier}`);
      return null;
    }

    const instance = response.DBInstances[0];

    return {
      db_identifier: instance.DBInstanceIdentifier,
      db_name: instance.DBName || instance.DBInstanceIdentifier,
      engine: instance.Engine,
      instance_class: instance.DBInstanceClass,
      status: instance.DBInstanceStatus,
      cluster_identifier: instance.DBClusterIdentifier || null
    };
  } catch (error) {
    logger.error(`Failed to get RDS instance details from AWS: ${dbIdentifier}`, { error: error.message });
    throw error;
  }
}

async function getAllAuroraClustersFromAWS() {
  try {
    const clusters = [];
    let marker = null;

    do {
      const command = new DescribeDBClustersCommand({
        Marker: marker
      });

      const response = await rds.send(command);

      if (response.DBClusters) {
        for (const cluster of response.DBClusters) {
          if (cluster.Engine && cluster.Engine.includes('aurora')) {
            clusters.push(cluster.DBClusterIdentifier);
          }
        }
      }

      marker = response.Marker;
    } while (marker);

    return clusters;
  } catch (error) {
    logger.error('Failed to get Aurora clusters from AWS', { error: error.message });
    throw error;
  }
}

async function getAuroraClusterActualState(clusterIdentifier) {
  try {
    const clusterCommand = new DescribeDBClustersCommand({
      DBClusterIdentifier: clusterIdentifier
    });

    const clusterResponse = await rds.send(clusterCommand);

    if (!clusterResponse.DBClusters || clusterResponse.DBClusters.length === 0) {
      logger.warn(`Aurora cluster not found in AWS: ${clusterIdentifier}`);
      return null;
    }

    const cluster = clusterResponse.DBClusters[0];

    const instances = [];
    if (cluster.DBClusterMembers) {
      for (const member of cluster.DBClusterMembers) {
        const instanceState = await getRDSInstanceActualState(member.DBInstanceIdentifier);
        if (instanceState) {
          instances.push({
            ...instanceState,
            is_cluster_writer: member.IsClusterWriter || false
          });
        }
      }
    }

    return {
      cluster_identifier: cluster.DBClusterIdentifier,
      cluster_name: cluster.DatabaseName || cluster.DBClusterIdentifier,
      engine: cluster.Engine,
      status: cluster.Status,
      instances: instances
    };
  } catch (error) {
    logger.error(`Failed to get Aurora cluster details from AWS: ${clusterIdentifier}`, { error: error.message });
    throw error;
  }
}

module.exports = {
  getAllRDSInstancesFromAWS,
  getRDSInstanceActualState,
  getAllAuroraClustersFromAWS,
  getAuroraClusterActualState
};
