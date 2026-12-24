const path = require('node:path');
const winston = require('winston');

const logDirectory = path.resolve(__dirname, '..', '..', 'logs');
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
    new winston.transports.File({
      filename: path.join(logDirectory, 'monitor.log'),
    }),
  ],
});

module.exports = { logger };
