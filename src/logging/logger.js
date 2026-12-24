const path = require('node:path');
const fs = require('node:fs/promises');
const winston = require('winston');

const logDirectory = path.resolve(__dirname, '..', '..', 'logs');
const logFile = path.join(logDirectory, 'monitor.log');
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json(),
  ),
  transports: [
    ...(process.env.HOST_ALARM_BRIDGE === 'true'
      ? [new winston.transports.Console()]
      : []),
    new winston.transports.File({ filename: logFile }),
  ],
});

async function resetLogFileTransport(targetLogger, filePath) {
  const fileTransport = targetLogger.transports?.find(
    (transport) =>
      transport instanceof winston.transports.File &&
      typeof transport.filename === 'string' &&
      path.resolve(transport.dirname, transport.filename) ===
        path.resolve(filePath),
  );
  if (!fileTransport) {
    await fs.rm(filePath, { force: true });
    return;
  }

  targetLogger.remove(fileTransport);
  const closed = new Promise((resolve) => fileTransport.once('closed', resolve));
  fileTransport.close();
  await closed;

  let clearError;
  try {
    await fs.rm(filePath, { force: true });
  } catch (error) {
    clearError = error;
  } finally {
    targetLogger.add(
      new winston.transports.File({ filename: filePath, lazy: true }),
    );
  }

  if (clearError) {
    throw clearError;
  }
}

module.exports = { logger, resetLogFileTransport };
