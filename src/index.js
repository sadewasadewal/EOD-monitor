const { settings } = require('./config/settings');
const { classifyScreenshot } = require('./detection/screenshot');
const { detectObservationAlert } = require('./detection/observation');
const { detectTimeoutAlert } = require('./detection/timeout');
const { createAlarm } = require('./alarms/alarm');
const { logger } = require('./logging/logger');
const { createDashboard } = require('./dashboard/server');
const { createMonitorController } = require('./monitor/controller');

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

async function main() {
  if (process.argv[2] === '--simulate') {
    runSimulation(process.argv.slice(3));
    return;
  }

  const controller = createMonitorController({ settings, logger });
  let stopping = false;
  let dashboard;
  async function shutdown(signal) {
    if (stopping) {
      return;
    }
    stopping = true;
    logger.info('Shutting down dashboard', { signal });
    try {
      await controller.stop({
        logout: settings.logoutOnShutdown,
      });
    } finally {
      await dashboard?.stop();
    }
  }

  dashboard = createDashboard({
    settings,
    controller,
    logger,
    onQuit: () => shutdown('dashboard'),
  });
  await dashboard.start();

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      void shutdown(signal).catch((error) => {
        logger.error('Shutdown failed', { message: error.message });
        process.exitCode = 1;
      });
    });
  }

  if (
    !settings.testMode &&
    settings.enableProductionMonitoring &&
    settings.groupName
  ) {
    void controller.start().catch((error) => {
      logger.error('Automatic monitoring startup failed', {
        message: error.message,
      });
    });
  }
}

main().catch((error) => {
  logger.error('Application failed to start', {
    message: error.message,
    stack: error.stack,
  });
  console.error(`EOD Monitor could not start: ${error.message}`);
  process.exitCode = 1;
});
