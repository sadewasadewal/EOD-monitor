const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const { settings } = require('../src/config/settings');

test('Python OCR extractor tests pass', () => {
  const result = spawnSync(
    settings.pythonExecutable,
    [...settings.pythonArgs, path.join(__dirname, 'test_extractor.py')],
    { stdio: 'inherit' },
  );

  if (result.error) {
    throw result.error;
  }
  assert.equal(result.status, 0);
});

test('Docker host alarm bridge tests pass', () => {
  const result = spawnSync(
    settings.pythonExecutable,
    [...settings.pythonArgs, path.join(__dirname, 'test_docker_monitor.py')],
    { stdio: 'inherit' },
  );

  if (result.error) {
    throw result.error;
  }
  assert.equal(result.status, 0);
});
