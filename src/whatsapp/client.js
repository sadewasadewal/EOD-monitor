const { Client, LocalAuth } = require('whatsapp-web.js');

function createWhatsAppClient(settings, logger) {
  const puppeteer = {
    headless: true,
    args: ['--disable-background-timer-throttling'],
  };
  if (settings.browserExecutablePath) {
    puppeteer.executablePath = settings.browserExecutablePath;
  }

  const client = new Client({
    authStrategy: new LocalAuth({ clientId: 'eod-monitor' }),
    puppeteer,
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
    async stop() {
      closing = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      await client.destroy();
    },
  };
}

module.exports = { createWhatsAppClient };
