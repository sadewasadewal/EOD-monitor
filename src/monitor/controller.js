const fs = require('node:fs/promises');
const path = require('node:path');
const { settings: defaultSettings, validateProductionSettings } = require('../config/settings');
const { createAlarm } = require('../alarms/alarm');
const { openDatabase } = require('../database/database');
const { logger: defaultLogger } = require('../logging/logger');
const { createGroupMonitor } = require('../whatsapp/group-monitor');
const { createWhatsAppClient } = require('../whatsapp/client');
const { qrToMatrix } = require('../dashboard/qr');

async function removeExpiredScreenshots(settings, logger) {
  const cutoff =
    Date.now() - settings.screenshotRetentionDays * 24 * 60 * 60 * 1000;
  await fs.mkdir(settings.screenshotDirectory, { recursive: true });

  for (const name of await fs.readdir(settings.screenshotDirectory)) {
    if (!/^eod-.*\.(jpg|png|webp)$/i.test(name)) {
      continue;
    }

    const filePath = path.join(settings.screenshotDirectory, name);
    const stat = await fs.stat(filePath);
    if (stat.isFile() && stat.mtimeMs < cutoff) {
      await fs.rm(filePath);
      logger.info('Expired locally stored screenshot removed', { filePath });
    }
  }
}

function createMonitorController({
  settings = defaultSettings,
  logger = defaultLogger,
} = {}) {
  let resources = null;
  let startPromise = null;
  let state = {
    status: 'stopped',
    connection: 'disconnected',
    monitoring: false,
    qrMatrix: null,
    groupId: '',
    error: null,
  };
  const listeners = new Set();

  function update(patch) {
    state = { ...state, ...patch, updatedAt: new Date().toISOString() };
    for (const listener of listeners) {
      listener(state);
    }
  }

  async function closeResources(activeResources) {
    activeResources.monitor.stop();
    activeResources.alarm.stop();
    try {
      await activeResources.whatsapp.stop();
    } finally {
      activeResources.database.close();
    }
  }

  async function startMonitor() {
    settings.groupId = '';
    update({
      status: 'starting',
      connection: 'connecting',
      monitoring: true,
      qrMatrix: null,
      groupId: '',
      error: null,
    });

    let database;
    try {
      if (settings.testMode) {
        throw new Error('Monitoring cannot start while TEST_MODE is enabled.');
      }
      validateProductionSettings(settings);
      await removeExpiredScreenshots(settings, logger);

      database = openDatabase(settings.databasePath);
      const alarm = createAlarm(logger, {
        hostBridge: settings.hostAlarmBridge,
      });
      const whatsapp = createWhatsAppClient(settings, logger, {
        onQr(qr) {
          update({
            status: 'running',
            connection: 'scan_qr',
            qrMatrix: qrToMatrix(qr),
            error: null,
          });
        },
        onState(connection, details = {}) {
          update({
            status: 'running',
            connection,
            qrMatrix: connection === 'scan_qr' ? state.qrMatrix : null,
            ...details,
          });
        },
      });
      const monitor = createGroupMonitor({
        client: whatsapp.client,
        settings,
        database,
        logger,
        alarm,
      });

      const activeResources = { alarm, database, monitor, whatsapp };
      resources = activeResources;
      logger.warn('Starting unofficial WhatsApp Web monitoring', {
        group: settings.groupName,
      });
      await whatsapp.start();
      if (resources === activeResources) {
        update({ status: 'running' });
      }
      return state;
    } catch (error) {
      if (resources?.database === database) {
        const activeResources = resources;
        resources = null;
        try {
          await closeResources(activeResources);
        } catch (closeError) {
          logger.error('Could not clean up failed monitoring startup', {
            message: closeError.message,
          });
        }
      } else if (database) {
        database.close();
      }
      update({
        status: 'error',
        connection: 'error',
        monitoring: false,
        qrMatrix: null,
        error: error.message,
      });
      logger.error('Monitoring failed to start', {
        message: error.message,
        stack: error.stack,
      });
      throw error;
    }
  }

  async function start() {
    if (resources) {
      return state;
    }
    if (startPromise) {
      return startPromise;
    }

    startPromise = startMonitor();
    try {
      return await startPromise;
    } finally {
      startPromise = null;
    }
  }

  async function stop({ logout = false } = {}) {
    if (startPromise) {
      await startPromise.catch(() => {});
    }
    settings.groupId = '';
    const activeResources = resources;
    if (!activeResources) {
      update({
        status: 'stopped',
        connection: 'disconnected',
        monitoring: false,
        qrMatrix: null,
        groupId: '',
        error: null,
      });
      return state;
    }

    resources = null;
    activeResources.monitor.stop();
    activeResources.alarm.stop();
    update({
      status: 'stopping',
      connection: 'disconnected',
      monitoring: false,
      qrMatrix: null,
      groupId: '',
    });
    try {
      await activeResources.whatsapp.stop({ logout });
      activeResources.database.close();
      update({ status: 'stopped', error: null });
      logger.info('Monitoring stopped');
      return state;
    } catch (error) {
      activeResources.database.close();
      update({ status: 'error', error: error.message });
      logger.error('Monitoring shutdown failed', {
        message: error.message,
        stack: error.stack,
      });
      throw error;
    }
  }

  function silenceAlarm() {
    resources?.alarm.stop();
    logger.info('Alarm stopped manually');
  }

  function settingsChanged() {
    settings.groupId = '';
    update({ groupId: '', error: null });
  }

  return {
    start,
    stop,
    silenceAlarm,
    settingsChanged,
    getState: () => ({ ...state }),
    onStateChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

module.exports = { createMonitorController };
