const fs = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');
const { settings, validateProductionSettings } = require('./config/settings');
const { classifyScreenshot } = require('./detection/screenshot');
const { detectObservationAlert } = require('./detection/observation');
const { detectTimeoutAlert } = require('./detection/timeout');
const { createAlarm } = require('./alarms/alarm');
const { openDatabase } = require('./database/database');
const { logger } = require('./logging/logger');

async function removeExpiredScreenshots() {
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

function runSimulation(args) {
  const alarm = createAlarm(logger, {
    hostBridge: settings.hostAlarmBridge,
  });
  const [kind, ...values] = args;
  let result;

  if (kind === 'observation') {
    const message = values.join(' ') || 'Observation Alert';
    result = {
      matched: detectObservationAlert(message),
      alarm: detectObservationAlert(message) ? 'alert' : null,
    };
  } else if (kind === 'timeout') {
    const timeout = detectTimeoutAlert(values.join(' '));
    result = timeout && {
      ...timeout,
      alarm: timeout.shouldAlarm ? 'alert' : null,
    };
  } else if (kind === 'screenshot') {
    const value = values[0];
    result =
      value === 'ocr-failure'
        ? classifyScreenshot({ ocrError: new Error('simulated OCR failure') })
        : classifyScreenshot({
            errorProcessCount: value === 'missing' ? undefined : value,
          });
  } else {
    throw new Error(
      'Simulation usage: npm run simulate -- observation | timeout "Timeout Count: 10" | screenshot 0|1|missing|ocr-failure',
    );
  }

  console.log(JSON.stringify(result, null, 2));
  if (result?.alarm && settings.enableTestAlarms) {
    alarm.play(result.alarm, `simulation:${kind}:${values.join('-')}`);
    console.log('Test alarm playing. Press Ctrl+C to stop.');
    process.once('SIGINT', () => {
      alarm.stop();
      process.exit(0);
    });
    return;
  }

  alarm.stop();
}

async function startProductionMonitor() {
  validateProductionSettings();
  await removeExpiredScreenshots();

  const database = openDatabase(settings.databasePath);
  const alarm = createAlarm(logger, {
    hostBridge: settings.hostAlarmBridge,
  });
  const { createWhatsAppClient } = require('./whatsapp/client');
  const { createGroupMonitor } = require('./whatsapp/group-monitor');
  const whatsapp = createWhatsAppClient(settings, logger);
  const operatorConsole = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  operatorConsole.on('line', (line) => {
    const command = line.trim().toLowerCase();
    if (command === 'ok') {
      alarm.stop();
      logger.info('Alarm stopped manually', { command });
    } else if (command === 'logout') {
      void shutdown('logout').catch((error) => {
        logger.error('Logout failed', { message: error.message });
        process.exitCode = 1;
      });
    }
  });
  logger.info('Type "ok" and press Enter to silence the current alarm');
  const monitor = createGroupMonitor({
    client: whatsapp.client,
    settings,
    database,
    logger,
    alarm,
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Shutting down monitor', { signal });
    operatorConsole.close();
    monitor.stop();
    alarm.stop();
    try {
      await whatsapp.stop({
        logout: signal === 'logout' || settings.logoutOnShutdown,
      });
    } finally {
      database.close();
    }
  }

  process.once('SIGINT', () => {
    void shutdown('SIGINT').catch((error) => {
      logger.error('Shutdown failed', { message: error.message });
      process.exitCode = 1;
    });
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM').catch((error) => {
      logger.error('Shutdown failed', { message: error.message });
      process.exitCode = 1;
    });
  });
  process.once('SIGHUP', () => {
    void shutdown('SIGHUP').catch((error) => {
      logger.error('Shutdown failed', { message: error.message });
      process.exitCode = 1;
    });
  });

  logger.warn('Starting unofficial WhatsApp Web monitoring', {
    group: settings.groupName,
  });
  await whatsapp.start();
}

async function main() {
  if (process.argv[2] === '--simulate') {
    runSimulation(process.argv.slice(3));
    return;
  }

  if (settings.testMode) {
    logger.info(
      'Test mode is active; no WhatsApp connection or real alarm will be started',
    );
    logger.info(
      'Use npm run simulate -- observation, timeout "Timeout Count: 10", or screenshot 0|1|missing|ocr-failure',
    );
    return;
  }

  await startProductionMonitor();
}

main().catch((error) => {
  logger.error('Application failed to start', {
    message: error.message,
    stack: error.stack,
  });
  process.exitCode = 1;
});
