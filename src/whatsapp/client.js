const { Client, LocalAuth } = require('whatsapp-web.js');
const fs = require('node:fs/promises');
const path = require('node:path');

function createWhatsAppClient(
  settings,
  logger,
  { onQr = () => {}, onState = () => {} } = {},
) {
  const puppeteer = {
    headless: settings.browserHeadless,
    args: [
      '--disable-background-timer-throttling',
      '--disable-dev-shm-usage',
      '--no-sandbox',
    ],
  };
  if (settings.browserExecutablePath) {
    puppeteer.executablePath = settings.browserExecutablePath;
  }

  const client = new Client({
    authStrategy: new LocalAuth({ clientId: 'eod-monitor' }),
    puppeteer,
    authTimeoutMs: 120000,
  });

  let reconnectTimer = null;
  let reconnectDelay = 1000;
  let closing = false;
  let initializing = false;

  client.on('qr', (qr) => {
    if (closing) {
      return;
    }
    logger.warn('WhatsApp QR authentication required; scan only from your own device');
    try {
      onQr(qr);
    } catch (error) {
      onState('qr_error', { error: error.message });
      logger.error('Could not render WhatsApp QR code', {
        message: error.message,
      });
    }
  });
  client.on('authenticated', () => {
    if (closing) {
      return;
    }
    onState('authenticated');
    logger.info('WhatsApp account authenticated');
  });
  client.on('ready', async () => {
    if (closing) {
      return;
    }
    reconnectDelay = 1000;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    onState('syncing');
    logger.info('WhatsApp client ready');
    try {
      const matches = (await client.getChats()).filter(
        (chat) => chat.isGroup && chat.name === settings.groupName,
      );
      if (closing) {
        return;
      }
      if (matches.length !== 1) {
        settings.groupId = '';
        onState('group_error', {
          error: 'The configured WhatsApp group name is not unique.',
        });
        logger.error('Configured WhatsApp group is not unique', {
          group: settings.groupName,
          matches: matches.length,
        });
        return;
      }

      settings.groupId = matches[0].id._serialized;
      onState('connected', { groupId: settings.groupId });
      logger.info('Configured WhatsApp group selected', {
        group: settings.groupName,
        groupId: settings.groupId,
      });
    } catch (error) {
      if (closing) {
        return;
      }
      settings.groupId = '';
      onState('group_error', {
        error: 'Could not resolve the configured WhatsApp group.',
      });
      logger.error('Could not resolve configured WhatsApp group', {
        group: settings.groupName,
        message: error.message,
      });
    }
  });
  client.on('auth_failure', (message) => {
    if (closing) {
      return;
    }
    onState('auth_error', { error: 'WhatsApp authentication failed.' });
    logger.error('WhatsApp authentication failed', { message });
  });
  client.on('disconnected', (reason) => {
    if (closing) {
      return;
    }
    onState('disconnected', { error: String(reason) });
    logger.warn('WhatsApp disconnected', { reason });
    scheduleReconnect();
  });

  async function initialize() {
    if (closing || initializing) {
      return;
    }
    initializing = true;
    onState('connecting');
    try {
      await client.initialize();
    } catch (error) {
      if (closing) {
        return;
      }
      onState('reconnecting', { error: error.message });
      logger.error('WhatsApp client initialization failed', {
        message: error.message,
      });
      scheduleReconnect();
    } finally {
      initializing = false;
    }
  }

  function scheduleReconnect() {
    if (closing || reconnectTimer) {
      return;
    }
    onState('reconnecting');
    const delay = reconnectDelay;
    reconnectDelay = Math.min(reconnectDelay * 2, 60000);
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      try {
        await client.destroy();
      } catch (error) {
        logger.warn('Error while resetting disconnected WhatsApp client', {
          message: error.message,
        });
      }
      await initialize();
    }, delay);
  }

  return {
    client,
    async start() {
      await initialize();
    },
    async stop({ logout = false } = {}) {
      closing = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (logout) {
        try {
          await client.logout();
          logger.info('WhatsApp account logged out');
        } catch (error) {
          logger.warn('Could not log out WhatsApp account remotely', {
            message: error.message,
          });
        }
      }
      await client.destroy();

      if (logout) {
        for (const directoryName of ['.wwebjs_auth', '.wwebjs_cache']) {
          await fs.rm(path.join(settings.projectRoot, directoryName), {
            recursive: true,
            force: true,
          });
        }
        logger.info('Local WhatsApp session files removed');
      }
    },
  };
}

module.exports = { createWhatsAppClient };
