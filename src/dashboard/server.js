const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { settings: defaultSettings } = require('../config/settings');
const {
  logger: defaultLogger,
  resetLogFileTransport,
} = require('../logging/logger');

const PUBLIC_DIRECTORY = path.join(__dirname, 'public');
const MAX_REQUEST_BYTES = 8192;
const MAX_LOG_BYTES = 128 * 1024;
const MAX_LOG_ENTRIES = 120;
const CONTENT_TYPES = {
  '/': 'text/html; charset=utf-8',
  '/app.js': 'text/javascript; charset=utf-8',
  '/styles.css': 'text/css; charset=utf-8',
};

function createHttpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isLocalHost(hostHeader) {
  if (!hostHeader) {
    return false;
  }
  try {
    const hostname = new URL(`http://${hostHeader}`).hostname.toLowerCase();
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

function assertLocalRequest(request) {
  if (!isLocalHost(request.headers.host)) {
    throw createHttpError(403, 'Dashboard is available only on this computer.');
  }
  if (request.method !== 'POST' || !request.headers.origin) {
    return;
  }

  try {
    const origin = new URL(request.headers.origin);
    if (
      !isLocalHost(origin.host) ||
      origin.host !== request.headers.host ||
      !['http:', 'https:'].includes(origin.protocol)
    ) {
      throw createHttpError(
        403,
        'Cross-origin dashboard actions are not allowed.',
      );
    }
  } catch (error) {
    if (error.statusCode) {
      throw error;
    }
    throw createHttpError(403, 'Invalid dashboard request origin.');
  }
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(value));
}

async function readJsonBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_REQUEST_BYTES) {
      throw createHttpError(413, 'Request body is too large.');
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw createHttpError(400, 'Request body must be valid JSON.');
  }
}

async function readRecentLogs(logFile) {
  let file;
  try {
    file = await fs.open(logFile, 'r');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  try {
    const { size } = await file.stat();
    const start = Math.max(0, size - MAX_LOG_BYTES);
    const buffer = Buffer.alloc(size - start);
    if (buffer.length > 0) {
      await file.read(buffer, 0, buffer.length, start);
    }
    let lines = buffer.toString('utf8').split(/\r?\n/);
    if (start > 0) {
      lines = lines.slice(1);
    }

    return lines
      .filter(Boolean)
      .slice(-MAX_LOG_ENTRIES)
      .flatMap((line) => {
        try {
          const entry = JSON.parse(line);
          const { level, timestamp, message, ...details } = entry;
          return [{ level, timestamp, message, details }];
        } catch {
          return [];
        }
      });
  } finally {
    await file.close();
  }
}

async function readSettingsBody(request) {
  const body = await readJsonBody(request);
  const groupName =
    typeof body?.groupName === 'string' ? body.groupName.trim() : null;
  const screenshotRetentionDays = Number(body?.screenshotRetentionDays);
  if (
    groupName === null ||
    groupName.length > 200 ||
    /[\r\n]/.test(groupName)
  ) {
    throw createHttpError(400, 'Enter a group name of up to 200 characters.');
  }
  if (
    !Number.isSafeInteger(screenshotRetentionDays) ||
    screenshotRetentionDays < 1 ||
    screenshotRetentionDays > 3650
  ) {
    throw createHttpError(
      400,
      'Screenshot retention must be between 1 and 3650 days.',
    );
  }
  return { groupName, screenshotRetentionDays };
}

async function writeSettingsFile(settings, values) {
  const envFile = path.join(settings.projectRoot, '.env');
  let contents;
  try {
    contents = await fs.readFile(envFile, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
    contents = '';
  }

  const updates = new Map([
    ['WHATSAPP_GROUP_NAME', JSON.stringify(values.groupName)],
    ['SCREENSHOT_RETENTION_DAYS', String(values.screenshotRetentionDays)],
  ]);
  const lines = contents.split(/\r?\n/);
  const seen = new Set();
  const output = lines.map((line) => {
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!match || !updates.has(match[1])) {
      return line;
    }
    seen.add(match[1]);
    return `${match[1]}=${updates.get(match[1])}`;
  });

  for (const [key, value] of updates) {
    if (!seen.has(key)) {
      if (output.length === 1 && output[0] === '') {
        output.length = 0;
      }
      output.push(`${key}=${value}`);
    }
  }

  const ending = contents.endsWith('\n') ? '\n' : '';
  const temporaryFile = `${envFile}.${randomUUID()}.tmp`;
  await fs.writeFile(temporaryFile, `${output.join('\n')}${ending}`, {
    mode: 0o600,
  });
  await fs.rename(temporaryFile, envFile);
}

function openBrowser(url, platform, logger) {
  if (platform === 'linux') {
    return;
  }
  const command =
    platform === 'win32'
      ? ['cmd.exe', ['/c', 'start', '', url]]
      : ['open', [url]];
  const child = spawn(command[0], command[1], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.once('error', (error) => {
    logger.warn('Could not open the dashboard browser automatically', {
      message: error.message,
      url,
    });
  });
  child.unref();
}

function createDashboard({
  settings = defaultSettings,
  controller,
  logger = defaultLogger,
  logFile = path.join(settings.projectRoot, 'logs', 'monitor.log'),
  clearLogs = () => resetLogFileTransport(logger, logFile),
  host = settings.dashboardHost,
  port = settings.dashboardPort,
  platform = process.platform,
  launchBrowser = true,
  onQuit = () => {},
} = {}) {
  if (!controller) {
    throw new Error('A monitor controller is required.');
  }
  if (
    !['127.0.0.1', 'localhost', '::1', '0.0.0.0'].includes(host) ||
    (host === '0.0.0.0' && !settings.hostAlarmBridge)
  ) {
    throw new Error('The dashboard must bind to a loopback address.');
  }

  const server = http.createServer((request, response) => {
    void (async () => {
      assertLocalRequest(request);
      const requestUrl = new URL(request.url, 'http://localhost');
      if (
        request.method === 'GET' &&
        Object.hasOwn(CONTENT_TYPES, requestUrl.pathname)
      ) {
        const fileName =
          requestUrl.pathname === '/' ? 'index.html' : requestUrl.pathname.slice(1);
        const content = await fs.readFile(path.join(PUBLIC_DIRECTORY, fileName));
        response.writeHead(200, {
          'Content-Type': CONTENT_TYPES[requestUrl.pathname],
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy':
            "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; img-src 'self' data:",
          'Referrer-Policy': 'no-referrer',
        });
        response.end(content);
        return;
      }

      if (request.method === 'GET' && requestUrl.pathname === '/api/state') {
        const [logs, currentState] = await Promise.all([
          readRecentLogs(logFile),
          Promise.resolve(controller.getState()),
        ]);
        sendJson(response, 200, {
          ...currentState,
          settings: {
            groupName: settings.groupName,
            screenshotRetentionDays: settings.screenshotRetentionDays,
            testMode: settings.testMode,
            enableProductionMonitoring: settings.enableProductionMonitoring,
          },
          logs,
        });
        return;
      }

      if (
        request.method === 'POST' &&
        requestUrl.pathname === '/api/logs/clear'
      ) {
        await clearLogs();
        sendJson(response, 200, { ok: true });
        return;
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/start') {
        try {
          await controller.start();
          sendJson(response, 200, controller.getState());
        } catch (error) {
          sendJson(response, error.statusCode || 400, {
            error: error.message,
            state: controller.getState(),
          });
        }
        return;
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/stop') {
        try {
          await controller.stop();
          sendJson(response, 200, controller.getState());
        } catch (error) {
          sendJson(response, 500, { error: error.message });
        }
        return;
      }

      if (
        request.method === 'POST' &&
        requestUrl.pathname === '/api/alarm/silence'
      ) {
        controller.silenceAlarm();
        sendJson(response, 200, { ok: true });
        return;
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/quit') {
        sendJson(response, 202, { ok: true });
        setTimeout(() => {
          void Promise.resolve(onQuit()).catch((error) => {
            logger.error('Dashboard shutdown failed', {
              message: error.message,
              stack: error.stack,
            });
          });
        }, 150).unref();
        return;
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/settings') {
        const values = await readSettingsBody(request);
        if (controller.getState().monitoring) {
          throw createHttpError(409, 'Stop monitoring before changing settings.');
        }
        await writeSettingsFile(settings, values);
        settings.groupName = values.groupName;
        settings.screenshotRetentionDays = values.screenshotRetentionDays;
        controller.settingsChanged();
        sendJson(response, 200, {
          groupName: settings.groupName,
          screenshotRetentionDays: settings.screenshotRetentionDays,
        });
        logger.info('Dashboard settings updated', {
          screenshotRetentionDays: settings.screenshotRetentionDays,
        });
        return;
      }

      sendJson(response, 404, { error: 'Not found.' });
    })().catch((error) => {
      logger.error('Dashboard request failed', {
        message: error.message,
        stack: error.stack,
      });
      if (!response.headersSent) {
        sendJson(response, error.statusCode || 500, {
          error: error.statusCode ? error.message : 'Dashboard request failed.',
        });
      } else {
        response.destroy(error);
      }
    });
  });

  return {
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          const urlHost =
            host === '0.0.0.0' ? '127.0.0.1' : host === '::1' ? '[::1]' : host;
          const url = `http://${urlHost}:${server.address().port}`;
          logger.info('Dashboard started', { url });
          if (launchBrowser) {
            openBrowser(url, platform, logger);
          }
          resolve(url);
        });
      });
    },
    stop() {
      return new Promise((resolve, reject) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

module.exports = { createDashboard, readRecentLogs };
