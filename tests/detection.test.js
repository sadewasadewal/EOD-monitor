const assert = require('node:assert/strict');
const test = require('node:test');

const { detectObservationAlert } = require('../src/detection/observation');
const {
  detectTimeoutAlert,
  extractTimeoutCount,
} = require('../src/detection/timeout');
const { classifyScreenshot } = require('../src/detection/screenshot');
const { createDuplicateChecker } = require('../src/utils/duplicate-check');

test('detects observation alerts case-insensitively and as a whole word', () => {
  assert.equal(detectObservationAlert('Observation Alert: check the batch'), true);
  assert.equal(detectObservationAlert('New observation alerts'), true);
  assert.equal(detectObservationAlert('Observation'), true);
  assert.equal(detectObservationAlert('No operational alerts'), false);
  assert.equal(detectObservationAlert('observational note'), false);
});

test('timeout count 9 does not trigger an alarm', () => {
  assert.deepEqual(detectTimeoutAlert('Timeout Count: 9'), {
    count: 9,
    shouldAlarm: false,
  });
});

test('timeout count 10 triggers an alarm', () => {
  assert.deepEqual(detectTimeoutAlert('Timeouts = 10'), {
    count: 10,
    shouldAlarm: true,
  });
});

test('timeout count 15 is extracted from a reversed count format', () => {
  assert.deepEqual(detectTimeoutAlert('15 timeouts'), {
    count: 15,
    shouldAlarm: true,
  });
});

test('timeout count parser supports alternate labels without matching durations', () => {
  assert.equal(extractTimeoutCount('Count of time outs: 12'), 12);
  assert.equal(extractTimeoutCount('Timeout after 15 seconds'), null);
  assert.equal(extractTimeoutCount('15 timeout seconds'), null);
  assert.equal(extractTimeoutCount('15 timeouts detected'), 15);
  assert.equal(extractTimeoutCount('Error count: 15'), null);
  assert.equal(detectTimeoutAlert('Timeout notification: 0').shouldAlarm, false);
});

test('hourly CEFT reports alarm when either core timeout count reaches 10', () => {
  const report = [
    'Time Range : 04:12 PM - 05:12 PM',
    'Inward CEFT Total : 367',
    '--- Core Timeout : 0',
    'Outward CEFT Total : 411',
    '--- Core Timeout : 10',
  ].join('\n');

  assert.deepEqual(detectTimeoutAlert(report), {
    count: 10,
    shouldAlarm: true,
  });
});

test('hourly CEFT reports with core timeout counts below 10 do not alarm', () => {
  const report = [
    'Time Range : 10:57 AM - 11:57 AM',
    'Inward CEFT Total : 881',
    '--- Core Timeout : 0',
    'Outward CEFT Total : 1029',
    '--- Core Timeout : 9',
  ].join('\n');

  assert.deepEqual(detectTimeoutAlert(report), {
    count: 9,
    shouldAlarm: false,
  });
});

test('zero screenshot errors permit a thumbs-up reaction without an alarm', () => {
  assert.deepEqual(classifyScreenshot({ errorProcessCount: 0 }), {
    status: 'success',
    errorProcessCount: 0,
    reaction: '👍',
    alarm: null,
    saveScreenshot: false,
  });
});

test('one screenshot error triggers an alarm and saves the screenshot', () => {
  assert.deepEqual(classifyScreenshot({ errorProcessCount: 1 }), {
    status: 'error',
    errorProcessCount: 1,
    reaction: null,
    alarm: 'error',
    saveScreenshot: true,
  });
});

test('multiple screenshot errors trigger an alarm and save the screenshot', () => {
  assert.equal(classifyScreenshot({ errorProcessCount: 4 }).status, 'error');
  assert.equal(classifyScreenshot({ errorProcessCount: 4 }).alarm, 'error');
  assert.equal(classifyScreenshot({ errorProcessCount: 4 }).saveScreenshot, true);
});

test('missing screenshot error count triggers an error alarm without assuming zero', () => {
  const result = classifyScreenshot({});

  assert.equal(result.status, 'review');
  assert.equal(result.reason, 'missing_or_invalid_error_count');
  assert.equal(result.reaction, null);
  assert.equal(result.alarm, 'error');
});

test('OCR failure requires review and never permits a reaction', () => {
  const result = classifyScreenshot({ ocrError: new Error('synthetic OCR failure') });

  assert.equal(result.status, 'review');
  assert.equal(result.reason, 'ocr_failure');
  assert.equal(result.reaction, null);
  assert.equal(result.alarm, 'review');
});

test('a repeated screenshot event key is detected as a duplicate', () => {
  const checker = createDuplicateChecker();

  assert.equal(checker.checkAndRemember('group-a:message-123'), false);
  assert.equal(checker.checkAndRemember('group-a:message-123'), true);
  assert.equal(checker.checkAndRemember('group-a:message-124'), false);
});
