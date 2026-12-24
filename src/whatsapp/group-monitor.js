const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { detectObservationAlert } = require('../detection/observation');
const { detectTimeoutAlert } = require('../detection/timeout');
const { classifyScreenshot } = require('../detection/screenshot');
const { runExtractor } = require('../ocr/processor');
const { reactToSuccessfulScreenshot } = require('./reactions');

const MIME_EXTENSIONS = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

function isAlarmEnabled(settings) {
  return !settings.testMode || settings.enableTestAlarms;
}

function createGroupMonitor({
  client,
  settings,
  database,
  logger,
  alarm,
  ocr = runExtractor,
}) {
  async function processOnce(event, callback) {
    if (!database.claimEvent(event)) {
      return;
    }

    try {
      const details = await callback();
      database.completeEvent(event.eventId, details);
    } catch (error) {
      database.failEvent(event.eventId);
      logger.error('Failed to process WhatsApp event', {
        eventId: event.eventId,
        message: error.message,
        stack: error.stack,
      });
    }
  }

  function reportScreenshotFailure(chat, messageId, error) {
    const result = classifyScreenshot({ ocrError: error });
    if (isAlarmEnabled(settings)) {
      alarm.play(result.alarm, `ocr:${messageId}`);
    }
    logger.error('Screenshot could not be analyzed; manual review is required', {
      alertName: 'Screenshot OCR error',
      group: chat.name,
      messageId,
      message: error.message,
    });
    return { result, extractionError: error.message };
  }

  async function handleScreenshot(message, chat, messageId) {
    let media;
    try {
      media = await message.downloadMedia();
    } catch (error) {
      return reportScreenshotFailure(chat, messageId, error);
    }
    if (!media || !MIME_EXTENSIONS.has(media.mimetype) || !media.data) {
      return reportScreenshotFailure(
        chat,
        messageId,
        new Error('Image attachment is missing or has an unsupported format'),
      );
    }

    const imageBuffer = Buffer.from(media.data, 'base64');
    if (imageBuffer.length === 0 || imageBuffer.length > MAX_IMAGE_BYTES) {
      return reportScreenshotFailure(
        chat,
        messageId,
        new Error('Image attachment is empty or exceeds the 25 MB limit'),
      );
    }

    await fs.mkdir(settings.screenshotDirectory, { recursive: true });
    const extension = MIME_EXTENSIONS.get(media.mimetype);
    const temporaryPath = path.join(
      settings.screenshotDirectory,
      `.eod-tmp-${randomUUID()}${extension}`,
    );
    const savedPath = path.join(
      settings.screenshotDirectory,
      `eod-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}${extension}`,
    );

    await fs.writeFile(temporaryPath, imageBuffer, { flag: 'wx' });
    let keepScreenshot = false;
    try {
      let extraction;
      try {
        extraction = await ocr(temporaryPath, {
          pythonExecutable: settings.pythonExecutable,
          pythonArgs: settings.pythonArgs,
        });
      } catch (error) {
        const outcome = reportScreenshotFailure(chat, messageId, error);
        const result = outcome.result;
        keepScreenshot = result.saveScreenshot;
        return outcome;
      }

      const result = classifyScreenshot({
        errorProcessCount: extraction.errorProcessCount,
      });
      keepScreenshot = result.saveScreenshot;

      if (result.status === 'success') {
        if (!settings.testMode) {
          await reactToSuccessfulScreenshot(message, result.reaction);
        }
      } else {
        if (isAlarmEnabled(settings)) {
          alarm.play(result.alarm, `screenshot:${messageId}`);
        }
        const alertName =
          result.status === 'error'
            ? 'Screenshot error alert'
            : 'Screenshot review alert';
        const reason =
          result.status === 'error'
            ? `${result.errorProcessCount} process error${result.errorProcessCount === 1 ? '' : 's'} detected`
            : 'Could not determine the screenshot error count';
        logger.warn('Screenshot requires attention🔊', {
          alertName,
          group: chat.name,
          messageId,
          reason,
          result,
          fields: extraction.fields,
          confidence: extraction.confidence,
        });
      }

      if (result.status === 'success') {
        logger.info('Screenshot has zero detected errors👍🏻', {
          group: chat.name,
          messageId,
          fields: extraction.fields,
          confidence: extraction.confidence,
          reaction: settings.testMode ? null : result.reaction,
        });
      }

      return {
        result,
        fields: extraction.fields,
        confidence: extraction.confidence,
      };
    } finally {
      if (keepScreenshot) {
        await fs.rename(temporaryPath, savedPath);
        logger.info('Screenshot saved locally for review', {
          messageId,
          path: savedPath,
        });
      } else {
        await fs.rm(temporaryPath, { force: true });
      }
    }
  }

  async function handleMessage(message) {
    if (message.fromMe) {
      return;
    }

    const chat = await message.getChat();
    if (!chat.isGroup || chat.name !== settings.groupName) {
      return;
    }
    if (
      !settings.testMode &&
      (!settings.groupId || chat.id?._serialized !== settings.groupId)
    ) {
      return;
    }

    const messageId = message.id?._serialized;
    if (!messageId) {
      logger.warn('Ignoring group message without a stable message ID', {
        group: chat.name,
      });
      return;
    }
    const baseEvent = {
      groupName: chat.name,
      messageId,
    };
    const body = typeof message.body === 'string' ? message.body : '';
    const isImageMessage = message.hasMedia && message.type === 'image';
    const observationAlert =
      !isImageMessage && detectObservationAlert(body);
    const timeout = isImageMessage ? null : detectTimeoutAlert(body);

    logger.info('WhatsApp message received from configured group', {
      group: chat.name,
      messageId,
      type: message.type,
      hasMedia: Boolean(message.hasMedia),
      observationAlert,
      timeoutAlert: !observationAlert && timeout !== null,
    });

    if (observationAlert) {
      const event = {
        ...baseEvent,
        eventId: `${chat.id?._serialized || chat.name}:${messageId}:observation`,
        eventType: 'observation',
      };
      await processOnce(event, async () => {
        if (isAlarmEnabled(settings)) {
          alarm.play('alert', event.eventId, { logPlaybackStart: false });
        }
        logger.warn('🚨Observation alert received🚨', {
          alertName: 'Observation alert',
          group: chat.name,
          messageId,
          body,
        });
        return { body };
      });
    }

    if (timeout && !observationAlert) {
      const event = {
        ...baseEvent,
        eventId: `${chat.id?._serialized || chat.name}:${messageId}:timeout`,
        eventType: 'timeout',
      };
      await processOnce(event, async () => {
        if (timeout.shouldAlarm && isAlarmEnabled(settings)) {
          alarm.play('alert', event.eventId);
        }
        const timeoutIcon = timeout.shouldAlarm ? '🔴' : '🟢';
        logger.info(`${timeoutIcon} Timeout notification received`, {
          alertName: 'Timeout alert',
          group: chat.name,
          messageId,
          count: timeout.count,
          shouldAlarm: timeout.shouldAlarm,
        });
        return timeout;
      });
    }

    if (!isImageMessage) {
      return;
    }

    const event = {
      ...baseEvent,
      eventId: `${chat.id?._serialized || chat.name}:${messageId}:screenshot`,
      eventType: 'screenshot',
    };
    await processOnce(event, () => handleScreenshot(message, chat, messageId));
  }

  function onMessage(message) {
    void handleMessage(message).catch((error) => {
      logger.error('WhatsApp message handler failed', {
        message: error.message,
        stack: error.stack,
      });
    });
  }

  client.on('message', onMessage);
  return {
    stop() {
      client.off('message', onMessage);
    },
  };
}

module.exports = { createGroupMonitor };
