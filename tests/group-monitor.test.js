const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createGroupMonitor } = require('../src/whatsapp/group-monitor');
const { openDatabase } = require('../src/database/database');

function createHarness(overrides = {}) {
  const client = new EventEmitter();
  const logged = [];
  const reactions = [];
  const alarms = [];
  const screenshotDirectory =
    overrides.screenshotDirectory || path.join(os.tmpdir(), `eod-test-${Date.now()}`);
  const settings = {
    groupName: 'Example EOD Group',
    groupId: '',
    testMode: true,
    enableTestAlarms: false,
    screenshotDirectory,
    pythonExecutable: 'py',
    pythonArgs: ['-3'],
    ...overrides.settings,
  };
  const logger = {
    info: (...args) => logged.push(['info', ...args]),
    warn: (...args) => logged.push(['warn', ...args]),
    error: (...args) => logged.push(['error', ...args]),
  };
  const database = openDatabase(':memory:');
  const monitor = createGroupMonitor({
    client,
    settings,
    database,
    logger,
    alarm: { play: (...args) => alarms.push(args) },
    ocr:
      overrides.ocr ||
      (async () => ({
        fields: { errorProcessCount: 0 },
        confidence: { errorProcessCount: 95 },
        errorProcessCount: 0,
      })),
  });

  return {
    client,
    database,
    monitor,
    logged,
    reactions,
    alarms,
    screenshotDirectory,
    close() {
      monitor.stop();
      database.close();
    },
  };
}

function createMessage({ name = 'Example EOD Group', body = '', hasMedia = false } = {}) {
  return {
    fromMe: false,
    body,
    hasMedia,
    type: hasMedia ? 'image' : 'chat',
    id: { _serialized: 'message-1' },
    getChat: async () => ({
      isGroup: true,
      name,
      id: { _serialized: `${name}@g.us` },
    }),
    downloadMedia: async () => ({
      mimetype: 'image/png',
      data: Buffer.from('synthetic image').toString('base64'),
    }),
    react: async () => {},
  };
}

function nextTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('only processes alerts from the configured group and deduplicates messages', async () => {
  const harness = createHarness();
  const message = createMessage({ body: 'Observation Alert: synthetic test' });

  try {
    harness.client.emit('message', createMessage({
      name: 'Another group',
      body: 'Observation Alert: ignored',
    }));
    harness.client.emit('message', message);
    harness.client.emit('message', message);
    await nextTurn();

    const observationLogs = harness.logged.filter(
      ([level, text]) => level === 'warn' && text === '🚨Observation alert received🚨',
    );
    assert.equal(observationLogs.length, 1);
    assert.equal(harness.alarms.length, 0);
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('logs configured-group message receipt and detector results without its content', async () => {
  const harness = createHarness();
  const body = 'Routine private message content';

  try {
    harness.client.emit('message', createMessage({ body }));
    await nextTurn();

    const received = harness.logged.find(
      ([level, text]) =>
        level === 'info' &&
        text === 'WhatsApp message received from configured group',
    );
    assert.deepEqual(received, [
      'info',
      'WhatsApp message received from configured group',
      {
        group: 'Example EOD Group',
        messageId: 'message-1',
        type: 'chat',
        hasMedia: false,
        observationAlert: false,
        timeoutAlert: false,
      },
    ]);
    assert.equal(JSON.stringify(received).includes(body), false);
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('hourly CEFT report with core timeout 10 alarms once if later count is higher', async () => {
  const harness = createHarness({
    settings: { enableTestAlarms: true },
  });
  const message = createMessage({
    body: [
      'Time Range : 04:12 PM - 05:12 PM',
      'Inward CEFT Total : 367',
      '--- Core Timeout : 0',
      'Outward CEFT Total : 411',
      '--- Core Timeout : 17',
    ].join('\n'),
  });

  try {
    harness.client.emit('message', message);
    await nextTurn();
    assert.equal(harness.alarms.length, 1);
    assert.equal(harness.alarms[0][0], 'alert');
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('normal hourly CEFT report does not alarm', async () => {
  const harness = createHarness({
    settings: { enableTestAlarms: true },
  });
  const message = createMessage({
    body: [
      'Time Range : 10:57 AM - 11:57 AM',
      'Inward CEFT Total : 881',
      '--- Core Timeout : 0',
      'Outward CEFT Total : 1029',
      '--- Core Timeout : 0',
    ].join('\n'),
  });

  try {
    harness.client.emit('message', message);
    await nextTurn();
    assert.equal(harness.alarms.length, 0);
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('timeout feed marks counts below 10 green and counts of 10 or more red', async () => {
  const harness = createHarness({ settings: { enableTestAlarms: true } });
  const belowThreshold = createMessage({ body: 'Timeout Count: 9' });
  belowThreshold.id._serialized = 'timeout-9';
  const atThreshold = createMessage({ body: 'Timeout Count: 10' });
  atThreshold.id._serialized = 'timeout-10';

  try {
    harness.client.emit('message', belowThreshold);
    harness.client.emit('message', atThreshold);
    await nextTurn();

    const notifications = harness.logged
      .filter(([, text]) => text.endsWith('Timeout notification received'))
      .map(([, text]) => text);
    assert.deepEqual(notifications, [
      '🟢 Timeout notification received',
      '🔴 Timeout notification received',
    ]);
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('observation alert with core timeouts triggers a single alarm', async () => {
  const harness = createHarness({
    settings: { enableTestAlarms: true },
  });
  const message = createMessage({
    body: [
      '🚨 Observation Alert 🚨',
      'Time Range : 04:12 PM - 04:27 PM',
      'Inward CEFT Total : 367',
      '--- Core Timeout : 17',
      'Outward CEFT Total : 411',
      '--- Core Timeout : 0',
      'Observation Alerts 🚨',
    ].join('\n'),
  });

  try {
    harness.client.emit('message', message);
    await nextTurn();
    assert.equal(harness.alarms.length, 1);
    assert.equal(harness.alarms[0][0], 'alert');
    assert.deepEqual(harness.alarms[0][2], { logPlaybackStart: false });
    const observationLog = harness.logged.find(
      ([, text]) => text === '🚨Observation alert received🚨',
    );
    assert.equal(observationLog[2].alertName, 'Observation alert');
    assert.equal(
      harness.logged.some(([, text]) =>
        text.endsWith('Timeout notification received'),
      ),
      false,
    );
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('test mode never reacts to a zero-error screenshot', async () => {
  const harness = createHarness();
  let reactionCount = 0;
  const message = createMessage({ hasMedia: true });
  message.react = async () => {
    reactionCount += 1;
  };

  try {
    harness.client.emit('message', message);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(reactionCount, 0);
    assert.equal(harness.alarms.length, 0);
    const files = await fs.readdir(harness.screenshotDirectory);
    assert.deepEqual(files, []);
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('approved zero-error production result reacts only with thumbs-up', async () => {
  const harness = createHarness({
    settings: { testMode: false, groupId: 'Example EOD Group@g.us' },
  });
  const reactions = [];
  const message = createMessage({ hasMedia: true });
  message.react = async (emoji) => {
    reactions.push(emoji);
  };

  try {
    harness.client.emit('message', message);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(reactions, ['👍']);
    assert.equal(harness.alarms.length, 0);
    assert.deepEqual(await fs.readdir(harness.screenshotDirectory), []);
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('zero-error screenshot does not alarm on alert text in its caption', async () => {
  const harness = createHarness({
    settings: { testMode: false, groupId: 'Example EOD Group@g.us' },
  });
  const reactions = [];
  const message = createMessage({
    body: 'Observation Alert - Timeout Count: 46',
    hasMedia: true,
  });
  message.react = async (emoji) => reactions.push(emoji);

  try {
    harness.client.emit('message', message);
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.deepEqual(reactions, ['👍']);
    assert.equal(harness.alarms.length, 0);
    assert.equal(
      harness.logged.some(
        ([, text]) =>
          text === '🚨Observation alert received🚨' ||
          text === '🔴 Timeout notification received',
      ),
      false,
    );
    assert.ok(
      harness.logged.some(
        ([, text]) => text === 'Screenshot has zero detected errors👍🏻',
      ),
    );
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('nonzero screenshot error alarms and retains the screenshot locally', async () => {
  const harness = createHarness({
    settings: { enableTestAlarms: true },
    ocr: async () => ({
      fields: { errorProcessCount: 2 },
      confidence: { errorProcessCount: 92 },
      errorProcessCount: 2,
    }),
  });
  const message = createMessage({ hasMedia: true });

  try {
    harness.client.emit('message', message);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(harness.alarms.length, 1);
    assert.equal(harness.alarms[0][0], 'error');
    const alertLog = harness.logged.find(
      ([, text]) => text === 'Screenshot requires attention🔊',
    );
    assert.equal(alertLog[2].alertName, 'Screenshot error alert');
    assert.equal(alertLog[2].reason, '2 process errors detected');
    const files = await fs.readdir(harness.screenshotDirectory);
    assert.equal(files.length, 1);
    assert.match(files[0], /^eod-/);
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});

test('unknown screenshot error count triggers an error alarm and never reacts', async () => {
  const harness = createHarness({
    settings: { testMode: false, groupId: 'Example EOD Group@g.us' },
    ocr: async () => ({
      fields: { errorProcessCount: null },
      confidence: { errorProcessCount: null },
      errorProcessCount: null,
    }),
  });
  const message = createMessage({ hasMedia: true });
  const reactions = [];
  message.react = async (emoji) => reactions.push(emoji);

  try {
    harness.client.emit('message', message);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(reactions, []);
    assert.equal(harness.alarms.length, 1);
    assert.equal(harness.alarms[0][0], 'error');
    assert.equal((await fs.readdir(harness.screenshotDirectory)).length, 1);
  } finally {
    harness.close();
    await fs.rm(harness.screenshotDirectory, { recursive: true, force: true });
  }
});
