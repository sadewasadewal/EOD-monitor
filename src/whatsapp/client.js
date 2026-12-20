const { Client, LocalAuth } = require('whatsapp-web.js');
const fs = require('node:fs/promises');
const path = require('node:path');

function createWhatsAppClient(settings, logger) {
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
    const qrcode = require('qrcode-terminal');
    logger.warn('WhatsApp QR authentication required; scan only from your own device');
    qrcode.generate(qr, { small: true });
  });
  client.on('authenticated', () => {
    logger.info('WhatsApp account authenticated');
  });
  client.on('ready', async () => {
    reconnectDelay = 1000;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    logger.info('WhatsApp client ready');
    try {
      const matches = (await client.getChats()).filter(
        (chat) => chat.isGroup && chat.name === settings.groupName,
      );
      if (matches.length !== 1) {
        settings.groupId = '';
        logger.error('Configured WhatsApp group is not unique', {
          group: settings.groupName,
          matches: matches.length,
        });
        return;
      }

      settings.groupId = matches[0].id._serialized;
      logger.info('Configured WhatsApp group selected', {
        group: settings.groupName,
        groupId: settings.groupId,
      });
    } catch (error) {
      settings.groupId = '';
      logger.error('Could not resolve configured WhatsApp group', {
        group: settings.groupName,
        message: error.message,
      });
    }
  });
  client.on('auth_failure', (message) => {
    logger.error('WhatsApp authentication failed', { message });
  });
  client.on('disconnected', (reason) => {
    logger.warn('WhatsApp disconnected', { reason });
    scheduleReconnect();
  });

  async function initialize() {
    if (closing || initializing) {
      return;
    }
    initializing = true;
    try {
      await client.initialize();
    } catch (error) {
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
