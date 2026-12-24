const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createDashboard } = require('../src/dashboard/server');

async function createDashboardFixture() {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eod-dashboard-'));
  const logFile = path.join(projectRoot, 'logs', 'monitor.log');
  await fs.mkdir(path.dirname(logFile), { recursive: true });
  await fs.writeFile(
    logFile,
    `${JSON.stringify({
      level: 'info',
      timestamp: '2026-01-01T12:00:00.000Z',
      message: 'Monitor ready',
      group: 'Test group',
    })}\n`,
  );
  await fs.writeFile(
    path.join(projectRoot, '.env'),
    'EXISTING_SETTING=keep-me\nWHATSAPP_GROUP_NAME=Old group\nSCREENSHOT_RETENTION_DAYS=30\n',
  );

  const state = {
    status: 'stopped',
    connection: 'disconnected',
    monitoring: false,
    qrMatrix: null,
  };
  const calls = [];
  const controller = {
    getState: () => ({ ...state }),
    start: async () => {
      calls.push('start');
      state.status = 'running';
      state.monitoring = true;
    },
    stop: async () => {
      calls.push('stop');
      state.status = 'stopped';
      state.monitoring = false;
    },
    silenceAlarm: () => calls.push('silence'),
    settingsChanged: () => calls.push('settings'),
  };
  const settings = {
    projectRoot,
    groupName: 'Old group',
    screenshotRetentionDays: 30,
    dashboardHost: '127.0.0.1',
    dashboardPort: 0,
    testMode: false,
    enableProductionMonitoring: true,
  };
  const logger = {
    info() {},
    warn() {},
    error() {},
  };
  const dashboard = createDashboard({
    settings,
    controller,
    logger,
    logFile,
    host: '127.0.0.1',
    port: 0,
    launchBrowser: false,
  });
  const url = await dashboard.start();

  return {
    calls,
    dashboard,
    projectRoot,
    settings,
    state,
    url,
  };
}

test('dashboard serves the UI and recent local logs', async () => {
  const fixture = await createDashboardFixture();
  try {
    const page = await fetch(fixture.url);
    assert.equal(page.status, 200);
    const markup = await page.text();
    assert.match(markup, /EOD Monitor/);
    assert.match(markup, /id="latest-update-message"/);
    assert.match(markup, /id="theme-toggle"/);
    assert.match(markup, /id="clear-logs"/);

    const response = await fetch(`${fixture.url}/api/state`);
    const state = await response.json();
    assert.equal(state.logs[0].message, 'Monitor ready');
    assert.equal(state.logs[0].details.group, 'Test group');
  } finally {
    await fixture.dashboard.stop();
    await fs.rm(fixture.projectRoot, { recursive: true, force: true });
  }
});

test('dashboard clears recent activity logs only after a local request', async () => {
  const fixture = await createDashboardFixture();
  const logFile = path.join(fixture.projectRoot, 'logs', 'monitor.log');
  try {
    const rejected = await fetch(`${fixture.url}/api/logs/clear`, {
      method: 'POST',
      headers: { Origin: 'http://attacker.example' },
    });
    assert.equal(rejected.status, 403);
    assert.match(await fs.readFile(logFile, 'utf8'), /Monitor ready/);

    const cleared = await fetch(`${fixture.url}/api/logs/clear`, {
      method: 'POST',
      headers: { Origin: fixture.url },
    });
    assert.equal(cleared.status, 200);
    assert.deepEqual(await cleared.json(), { ok: true });
    await assert.rejects(fs.access(logFile), { code: 'ENOENT' });

    const stateResponse = await fetch(`${fixture.url}/api/state`);
    const state = await stateResponse.json();
    assert.deepEqual(state.logs, []);
  } finally {
    await fixture.dashboard.stop();
    await fs.rm(fixture.projectRoot, { recursive: true, force: true });
  }
});

test('dashboard controls monitoring and rejects cross-origin actions', async () => {
  const fixture = await createDashboardFixture();
  try {
    const rejected = await fetch(`${fixture.url}/api/start`, {
      method: 'POST',
      headers: { Origin: 'http://attacker.example' },
    });
    assert.equal(rejected.status, 403);
    assert.deepEqual(fixture.calls, []);

    const started = await fetch(`${fixture.url}/api/start`, {
      method: 'POST',
      headers: { Origin: fixture.url },
    });
    assert.equal(started.status, 200);
    assert.deepEqual(fixture.calls, ['start']);
  } finally {
    await fixture.dashboard.stop();
    await fs.rm(fixture.projectRoot, { recursive: true, force: true });
  }
});

test('dashboard saves only supported settings and preserves other local values', async () => {
  const fixture = await createDashboardFixture();
  try {
    const response = await fetch(`${fixture.url}/api/settings`, {
      method: 'POST',
      headers: {
        Origin: fixture.url,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        groupName: 'Operations EOD',
        screenshotRetentionDays: 14,
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(fixture.settings.groupName, 'Operations EOD');
    assert.equal(fixture.settings.screenshotRetentionDays, 14);
    assert.deepEqual(fixture.calls, ['settings']);

    const envFile = await fs.readFile(
      path.join(fixture.projectRoot, '.env'),
      'utf8',
    );
    assert.match(envFile, /EXISTING_SETTING=keep-me/);
    assert.match(envFile, /WHATSAPP_GROUP_NAME="Operations EOD"/);
    assert.match(envFile, /SCREENSHOT_RETENTION_DAYS=14/);
  } finally {
    await fixture.dashboard.stop();
    await fs.rm(fixture.projectRoot, { recursive: true, force: true });
  }
});

test('dashboard prevents settings changes while monitoring and refuses public binds', async () => {
  const fixture = await createDashboardFixture();
  try {
    fixture.state.monitoring = true;
    const response = await fetch(`${fixture.url}/api/settings`, {
      method: 'POST',
      headers: {
        Origin: fixture.url,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        groupName: 'Changed group',
        screenshotRetentionDays: 14,
      }),
    });
    assert.equal(response.status, 409);

    assert.throws(
      () =>
        createDashboard({
          settings: fixture.settings,
          controller: { getState: () => ({}) },
          host: '0.0.0.0',
        }),
      /loopback address/,
    );
  } finally {
    await fixture.dashboard.stop();
    await fs.rm(fixture.projectRoot, { recursive: true, force: true });
  }
});
