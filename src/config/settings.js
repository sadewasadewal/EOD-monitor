const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const isWindows = process.platform === 'win32';
const projectRoot = path.resolve(__dirname, '..', '..');
const windowsChromePath =
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const virtualEnvPython = path.join(
  projectRoot,
  '.venv',
  isWindows ? 'Scripts' : 'bin',
  isWindows ? 'python.exe' : 'python',
);
const hasVirtualEnv = fs.existsSync(virtualEnvPython);

function readBoolean(name, defaultValue) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    return defaultValue;
  }

  if (/^(true|1|yes)$/i.test(value)) {
    return true;
  }
  if (/^(false|0|no)$/i.test(value)) {
    return false;
  }

  throw new Error(`${name} must be true or false`);
}

function readPositiveInteger(name, defaultValue) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    return defaultValue;
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

const settings = {
  testMode: readBoolean('TEST_MODE', false),
  enableProductionMonitoring: readBoolean(
    'ENABLE_PRODUCTION_MONITORING',
    true,
  ),
  enableTestAlarms: readBoolean('ENABLE_TEST_ALARMS', false),
  hostAlarmBridge: readBoolean('HOST_ALARM_BRIDGE', false),
  browserHeadless: readBoolean('BROWSER_HEADLESS', false),
  logoutOnShutdown: readBoolean('LOGOUT_ON_SHUTDOWN', false),
  groupName: process.env.WHATSAPP_GROUP_NAME?.trim() || '',
  groupId: '',
  pythonExecutable:
    process.env.PYTHON_EXECUTABLE ||
    (hasVirtualEnv ? virtualEnvPython : isWindows ? 'py' : 'python3'),
  pythonArgs:
    isWindows && !process.env.PYTHON_EXECUTABLE && !hasVirtualEnv ? ['-3'] : [],
  browserExecutablePath:
    process.env.BROWSER_EXECUTABLE_PATH ||
    (isWindows && fs.existsSync(windowsChromePath)
      ? windowsChromePath
      : undefined),
  screenshotRetentionDays: readPositiveInteger(
    'SCREENSHOT_RETENTION_DAYS',
    30,
  ),
  dashboardPort: readPositiveInteger('DASHBOARD_PORT', 8765),
  dashboardHost: process.env.DASHBOARD_HOST || '127.0.0.1',
  projectRoot,
  screenshotDirectory: path.join(projectRoot, 'screenshots'),
  databasePath: path.resolve(
    projectRoot,
    'data',
    'events.sqlite',
  ),
};

function validateProductionSettings(config = settings) {
  if (config.testMode) {
    return;
  }
  if (!config.enableProductionMonitoring) {
    throw new Error(
      'Production monitoring is disabled. Set ENABLE_PRODUCTION_MONITORING=true only after reviewing the deployment.',
    );
  }
  if (!config.groupName) {
    throw new Error(
      'WHATSAPP_GROUP_NAME must exactly match the WhatsApp group title.',
    );
  }
}

module.exports = { settings, validateProductionSettings };
