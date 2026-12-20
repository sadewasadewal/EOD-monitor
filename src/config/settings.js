const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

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
  testMode: readBoolean('TEST_MODE', true),
  enableProductionMonitoring: readBoolean(
    'ENABLE_PRODUCTION_MONITORING',
    false,
  ),
  enableTestAlarms: readBoolean('ENABLE_TEST_ALARMS', false),
  groupName: process.env.WHATSAPP_GROUP_NAME?.trim() || '',
  groupId: '',
  pythonExecutable: process.env.PYTHON_EXECUTABLE || 'py',
  pythonArgs: process.env.PYTHON_EXECUTABLE ? [] : ['-3'],
  browserExecutablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
  screenshotRetentionDays: readPositiveInteger(
    'SCREENSHOT_RETENTION_DAYS',
    30,
  ),
  projectRoot: path.resolve(__dirname, '..', '..'),
  screenshotDirectory: path.resolve(__dirname, '..', '..', 'screenshots'),
  databasePath: path.resolve(
    __dirname,
    '..',
    '..',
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
