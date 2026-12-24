const stateElements = {
  statusLabel: document.querySelector('#status-label'),
  statusTitle: document.querySelector('#status-title'),
  statusDescription: document.querySelector('#status-description'),
  statusDot: document.querySelector('#status-dot'),
  statusSymbol: document.querySelector('#status-symbol'),
  connectionBadge: document.querySelector('#connection-badge'),
  connectionTitle: document.querySelector('#connection-title'),
  connectionHelp: document.querySelector('#connection-help'),
  groupLabel: document.querySelector('#group-label'),
  qrCanvas: document.querySelector('#qr-canvas'),
  qrPlaceholder: document.querySelector('#qr-placeholder'),
  qrPlaceholderText: document.querySelector('#qr-placeholder-text'),
  qrInstructions: document.querySelector('#qr-instructions'),
  monitorButton: document.querySelector('#monitor-button'),
  silenceButton: document.querySelector('#silence-button'),
  saveSettings: document.querySelector('#save-settings'),
  groupName: document.querySelector('#group-name'),
  retentionDays: document.querySelector('#retention-days'),
  settingsHint: document.querySelector('#settings-hint'),
  activityList: document.querySelector('#activity-list'),
  activityCount: document.querySelector('#activity-count'),
  emptyActivity: document.querySelector('#empty-activity'),
  toast: document.querySelector('#toast'),
  currentTime: document.querySelector('#current-time'),
  latestUpdateMessage: document.querySelector('#latest-update-message'),
  latestUpdateDetails: document.querySelector('#latest-update-details'),
  latestUpdateTime: document.querySelector('#latest-update-time'),
};

const seenLogs = new Set();
const themeToggle = document.querySelector('#theme-toggle');
const themeIcon = document.querySelector('#theme-icon');
const themeLabel = document.querySelector('#theme-label');
let toastTimer;
let currentState;
let hasLoadedSettings = false;

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  stateElements.toast.textContent = message;
  stateElements.toast.classList.toggle('error', isError);
  stateElements.toast.classList.add('visible');
  toastTimer = setTimeout(() => {
    stateElements.toast.classList.remove('visible');
  }, 3600);
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || 'The request could not be completed.');
  }
  return result;
}

function setQr(matrix) {
  const canvas = stateElements.qrCanvas;
  const placeholder = stateElements.qrPlaceholder;
  const context = canvas.getContext('2d');
  const visible = Array.isArray(matrix) && matrix.length > 0;
  if (!visible) {
    canvas.classList.remove('visible');
    canvas.setAttribute('aria-hidden', 'true');
    placeholder.hidden = false;
    return;
  }

  const moduleCount = matrix.length;
  const scale = 5;
  canvas.width = moduleCount * scale;
  canvas.height = moduleCount * scale;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#111827';
  matrix.forEach((row, y) => {
    row.forEach((isDark, x) => {
      if (isDark) {
        context.fillRect(x * scale, y * scale, scale, scale);
      }
    });
  });
  canvas.classList.add('visible');
  canvas.setAttribute('aria-hidden', 'false');
  placeholder.hidden = true;
}

function connectionCopy(connection) {
  const copy = {
    disconnected: [
      'Not connected',
      'Waiting to connect',
      'Start the monitor to connect to WhatsApp.',
    ],
    connecting: [
      'Connecting',
      'Connecting to WhatsApp',
      'Opening a secure WhatsApp Web session.',
    ],
    scan_qr: [
      'Scan QR code',
      'Link your WhatsApp',
      'Scan the code with WhatsApp on your phone.',
    ],
    authenticated: ['Authenticated', 'WhatsApp linked', 'Loading your group list.'],
    syncing: [
      'Syncing',
      'Finding your group',
      'Checking the configured group against your WhatsApp chats.',
    ],
    connected: [
      'Connected',
      'WhatsApp is connected',
      'The selected group is being monitored.',
    ],
    reconnecting: [
      'Reconnecting',
      'Connection interrupted',
      'The monitor is trying to reconnect automatically.',
    ],
    group_error: [
      'Group issue',
      'Could not select the group',
      'Check the exact group title in settings.',
    ],
    auth_error: [
      'Login issue',
      'WhatsApp authentication failed',
      'Stop and start monitoring, then scan a new QR code.',
    ],
    qr_error: [
      'QR unavailable',
      'Could not display the QR code',
      'Check the activity feed for details.',
    ],
    error: ['Error', 'Connection error', 'Check the activity feed for details.'],
  };
  return copy[connection] || copy.disconnected;
}

function renderState(state) {
  currentState = state;
  const active = Boolean(state.monitoring);
  const testMode = Boolean(state.settings?.testMode);
  const [connectionBadge, connectionTitle, connectionHelp] =
    connectionCopy(state.connection);
  const connectionHasError = [
    'group_error',
    'auth_error',
    'qr_error',
    'error',
  ].includes(state.connection);

  stateElements.statusLabel.textContent = testMode
    ? 'Test mode'
    : active
      ? 'Monitor active'
      : state.status === 'error'
        ? 'Needs attention'
        : 'Monitor stopped';
  stateElements.statusTitle.textContent = testMode
    ? 'Monitoring is disabled in test mode'
    : active && connectionHasError
      ? 'Connection needs attention'
      : active
        ? state.connection === 'connected'
          ? 'Your group is being monitored'
          : 'Monitor is running'
        : state.status === 'error'
          ? 'The monitor could not start'
          : 'Your monitor is ready';
  stateElements.statusDescription.textContent = testMode
    ? 'Turn off TEST_MODE in your local configuration to connect to WhatsApp.'
    : active
      ? state.error ||
        (state.connection === 'connected'
          ? `Watching ${state.settings?.groupName || 'your configured group'} for EOD alerts.`
          : connectionHelp)
      : state.error || 'Start monitoring when your group settings are ready.';
  stateElements.statusDot.style.background =
    state.status === 'error' || state.connection.endsWith('_error')
      ? '#d45a5e'
      : active
        ? '#39b482'
        : '#a6afbd';
  stateElements.statusSymbol.classList.toggle(
    'is-error',
    state.status === 'error' || connectionHasError,
  );
  stateElements.connectionBadge.textContent = connectionBadge;
  stateElements.connectionBadge.className = 'connection-badge';
  if (state.connection === 'connected') {
    stateElements.connectionBadge.classList.add('connected');
  } else if (['scan_qr', 'reconnecting', 'syncing'].includes(state.connection)) {
    stateElements.connectionBadge.classList.add('warning');
  } else if (state.connection.endsWith('_error') || state.connection === 'error') {
    stateElements.connectionBadge.classList.add('error');
  }
  stateElements.connectionTitle.textContent = connectionTitle;
  stateElements.connectionHelp.textContent =
    state.error && state.connection !== 'connected' ? state.error : connectionHelp;
  stateElements.groupLabel.textContent =
    state.settings?.groupName || 'No group selected';
  stateElements.monitorButton.textContent = active ? 'Stop monitoring' : 'Start monitoring';
  stateElements.monitorButton.classList.toggle('button-danger', active);
  stateElements.monitorButton.disabled = testMode;
  stateElements.silenceButton.disabled = !active;
  stateElements.saveSettings.disabled = active;
  stateElements.groupName.disabled = active;
  stateElements.retentionDays.disabled = active;
  stateElements.settingsHint.textContent = active
    ? 'Stop monitoring before changing settings.'
    : 'Changes apply after saving.';
  if (!hasLoadedSettings || document.activeElement !== stateElements.groupName) {
    stateElements.groupName.value = state.settings?.groupName || '';
  }
  if (!hasLoadedSettings || document.activeElement !== stateElements.retentionDays) {
    stateElements.retentionDays.value =
      state.settings?.screenshotRetentionDays || 30;
  }
  hasLoadedSettings = true;
  stateElements.qrPlaceholderText.textContent = active
    ? 'Waiting for a WhatsApp QR code'
    : 'Start monitoring to connect WhatsApp';
  stateElements.qrInstructions.hidden = state.connection !== 'scan_qr';
  setQr(state.qrMatrix);
  const logs = filterObservationNoise(state.logs || []);
  renderLatestUpdate(logs);
  renderLogs(logs);
}

function filterObservationNoise(logs) {
  const observationMessageKeys = new Set(
    logs
      .filter((log) => log.message === '🚨Observation alert received🚨')
      .map(
        (log) =>
          `${log.details?.group || ''}\0${log.details?.messageId || ''}`,
      ),
  );
  return logs.filter((log) => {
    const details = log.details || {};
    if (
      log.message === 'WhatsApp message received from configured group' &&
      details.observationAlert
    ) {
      return false;
    }
    if (
      log.message === 'macOS alarm playback started' &&
      typeof details.eventId === 'string' &&
      details.eventId.endsWith(':observation')
    ) {
      return false;
    }
    return !(
      typeof log.message === 'string' &&
      log.message.endsWith('Timeout notification received') &&
      observationMessageKeys.has(`${details.group || ''}\0${details.messageId || ''}`)
    );
  });
}

function logMessage(log) {
  const timeoutCount = Number(log.details?.count);
  const message = typeof log.message === 'string' &&
    log.message.endsWith('Timeout notification received') &&
    Number.isFinite(timeoutCount)
    ? `${timeoutCount < 10 ? '🟢' : '🔴'} Timeout notification received`
    : log.message || 'Monitor event';
  return log.details?.alertName
    ? `${log.details.alertName} — ${message}`
    : message;
}

function logDetails(log) {
  return Object.entries(log.details || {})
    .filter(
      ([key, value]) =>
        key !== 'stack' && key !== 'alertName' && value !== undefined,
    )
    .map(
      ([key, value]) =>
        `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
    )
    .join(' · ');
}

function renderLatestUpdate(logs) {
  const latestUpdate = [...logs]
    .reverse()
    .find(
      (log) =>
        typeof log.details?.alertName === 'string' ||
        (typeof log.message === 'string' &&
          log.message.startsWith('Screenshot has zero detected errors')),
    );
  const latest = latestUpdate || logs[logs.length - 1];
  stateElements.latestUpdateMessage.textContent = latest
    ? logMessage(latest)
    : 'No updates yet';
  stateElements.latestUpdateDetails.textContent = latest
    ? logDetails(latest) || 'Monitor activity'
    : 'Monitor activity will appear here.';
}

function renderLogs(logs) {
  if (
    logs.length === 0 &&
    stateElements.activityList.querySelectorAll('.activity-row').length === 0
  ) {
    stateElements.emptyActivity.hidden = false;
    stateElements.activityCount.textContent = 'Showing recent events';
    return;
  }

  stateElements.emptyActivity.remove();
  for (const log of logs) {
    const identity = `${log.timestamp}|${log.level}|${log.message}|${JSON.stringify(log.details)}`;
    if (seenLogs.has(identity)) {
      continue;
    }
    if (seenLogs.size >= 500) {
      seenLogs.delete(seenLogs.values().next().value);
    }
    seenLogs.add(identity);
    const row = document.createElement('div');
    row.className = 'activity-row';

    const time = document.createElement('time');
    time.className = 'activity-time';
    time.title = 'Current local computer time';

    const level = document.createElement('span');
    level.className = `activity-level ${log.level || 'info'}`;
    level.setAttribute('aria-label', log.level || 'info');

    const message = document.createElement('div');
    message.className = 'activity-message';
    const heading = document.createElement('strong');
    heading.textContent = logMessage(log);
    message.append(heading);
    const details = logDetails(log);
    if (details) {
      const detailLine = document.createElement('span');
      detailLine.className = 'activity-details';
      detailLine.textContent = details;
      message.append(detailLine);
    }
    row.append(time, level, message);
    stateElements.activityList.prepend(row);
  }

  while (stateElements.activityList.children.length > 120) {
    stateElements.activityList.lastElementChild.remove();
  }
  const count = stateElements.activityList.querySelectorAll('.activity-row').length;
  stateElements.activityCount.textContent = `${count} recent event${count === 1 ? '' : 's'}`;
  updateActivityTimes();
}

async function refreshState() {
  try {
    const state = await request('/api/state');
    renderState(state);
  } catch (error) {
    stateElements.statusLabel.textContent = 'Dashboard offline';
    stateElements.statusTitle.textContent = 'Cannot reach the monitor';
    stateElements.statusDescription.textContent = error.message;
    stateElements.statusDot.style.background = '#d45a5e';
  }
}

stateElements.monitorButton.addEventListener('click', async () => {
  stateElements.monitorButton.disabled = true;
  try {
    if (currentState?.monitoring) {
      await request('/api/stop', { method: 'POST' });
      showToast('Monitoring stopped.');
    } else {
      await request('/api/start', { method: 'POST' });
      showToast('Monitor started. Waiting for WhatsApp to connect.');
    }
  } catch (error) {
    showToast(error.message, true);
  } finally {
    await refreshState();
  }
});

stateElements.silenceButton.addEventListener('click', async () => {
  try {
    await request('/api/alarm/silence', { method: 'POST' });
    showToast('Alarm silenced.');
  } catch (error) {
    showToast(error.message, true);
  }
});

document.querySelector('#settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  stateElements.saveSettings.disabled = true;
  try {
    await request('/api/settings', {
      method: 'POST',
      body: JSON.stringify({
        groupName: stateElements.groupName.value,
        screenshotRetentionDays: Number(stateElements.retentionDays.value),
      }),
    });
    hasLoadedSettings = false;
    await refreshState();
    showToast('Settings saved to your local configuration.');
  } catch (error) {
    showToast(error.message, true);
  } finally {
    stateElements.saveSettings.disabled = Boolean(currentState?.monitoring);
  }
});

document.querySelector('#refresh-logs').addEventListener('click', refreshState);
document.querySelector('#clear-logs').addEventListener('click', async (event) => {
  if (!confirm('Are you sure you want to delete all recent activity logs?')) {
    return;
  }

  const button = event.currentTarget;
  button.disabled = true;
  try {
    await request('/api/logs/clear', { method: 'POST' });
    seenLogs.clear();
    stateElements.activityList.replaceChildren(stateElements.emptyActivity);
    stateElements.emptyActivity.hidden = false;
    stateElements.activityCount.textContent = 'Showing recent events';
    await refreshState();
    showToast('Recent activity logs cleared.');
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
});
document.querySelector('#quit-button').addEventListener('click', async () => {
  if (!confirm('Close EOD Monitor and stop monitoring?')) return;
  try {
    await request('/api/quit', { method: 'POST' });
    showToast('EOD Monitor is shutting down.');
  } catch (error) {
    showToast(error.message, true);
  }
});
document.querySelectorAll('.nav-item').forEach((item) => {
  item.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach((navItem) => navItem.classList.remove('active'));
    item.classList.add('active');
  });
});

function updateClock() {
  stateElements.currentTime.textContent = new Date().toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  updateActivityTimes();
}

function updateActivityTimes() {
  const localTime = new Date();
  const timeText = localTime.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  for (const element of stateElements.activityList.querySelectorAll('time')) {
    element.dateTime = localTime.toISOString();
    element.textContent = timeText;
  }
  stateElements.latestUpdateTime.dateTime = localTime.toISOString();
  stateElements.latestUpdateTime.textContent = `Local time ${timeText}`;
}

function setTheme(theme, persist = false) {
  const dark = theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  themeToggle.setAttribute('aria-pressed', String(dark));
  themeToggle.setAttribute(
    'aria-label',
    `Switch to ${dark ? 'light' : 'dark'} mode`,
  );
  themeIcon.textContent = dark ? '☀' : '☾';
  themeLabel.textContent = dark ? 'Light mode' : 'Dark mode';
  document.querySelector('meta[name="theme-color"]').content = dark
    ? '#0c1421'
    : '#f5f7fb';
  if (persist) {
    localStorage.setItem('eod-monitor-theme', dark ? 'dark' : 'light');
  }
}

try {
  const savedTheme = localStorage.getItem('eod-monitor-theme');
  setTheme(savedTheme === 'dark' ? 'dark' : 'light');
} catch {
  setTheme('light');
}

themeToggle.addEventListener('click', () => {
  try {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
  } catch {
    showToast('Theme changed, but the preference could not be saved.', true);
  }
});

updateClock();
refreshState();
setInterval(refreshState, 2000);
setInterval(updateClock, 1000);
