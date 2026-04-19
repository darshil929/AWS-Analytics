(async () => {
  try {
    const { loadSecretsToEnv } = require('./config/secretsManager');
    await loadSecretsToEnv();

    const express = require('express');
    const cors = require('cors');
    const { verifyDbConnection } = require('./config/db');
    const ecsRoutes = require('./routes/ecsRoutes');
    const authRoutes = require('./auth/routes/authRoutes');
    const analyticsRoutes = require('./analytics/routes/analyticsRoutes');
    const authMiddleware = require('./auth/middleware/authMiddleware');
    const logger = require('./utils/logger');
    const { initECSScheduler, resetStuckSyncOnStartup } = require('./scheduler/ecsCronJobs');
    const { initAnalyticsScheduler } = require('./analytics/cron/analyticsScheduler');
    const { initPricingScheduler } = require('./analytics/ec2/cron/pricingScheduler');
    const { holidayRoutes } = require('./modules/holidays');

    const app = express();
    const PORT = process.env.PORT || 3000;

    app.use(cors());
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));

    app.use('/api/auth', authRoutes);
    app.use('/api/ecs', authMiddleware, ecsRoutes);
    app.use('/api/analytics', authMiddleware, analyticsRoutes);
    app.use('/api/holidays', authMiddleware, holidayRoutes);

    app.get('/health', authMiddleware, (req, res) => {
      res.status(200).json({
        success: true,
        message: 'Server is running',
        timestamp: new Date().toISOString(),
        user: req.user
      });
    });

    app.use((req, res) => {
      res.status(404).json({
        success: false,
        error: {
          message: 'Route not found',
          code: 'NOT_FOUND'
        }
      });
    });

    app.use((err, req, res, next) => {
      logger.error('Unhandled error occurred', { error: err.message, stack: err.stack });
      res.status(500).json({
        success: false,
        error: {
          message: 'Internal server error',
          code: 'INTERNAL_ERROR'
        }
      });
    });

    async function startServer() {
      try {
        await verifyDbConnection();
        
        await resetStuckSyncOnStartup();
        
        await initECSScheduler();
        await initAnalyticsScheduler();
        initPricingScheduler();
        
        app.listen(PORT, () => {
          logger.info(`Server started successfully on port ${PORT}`);
        });
      } catch (error) {
        logger.error('Failed to start server', { error: error.message });
        process.exit(1);
      }
    }

    startServer();

    module.exports = app;

  } catch (error) {
    console.error('FATAL: Failed to start application:', error.message);
    console.error(error.stack);
    process.exit(1);
  }
})();
