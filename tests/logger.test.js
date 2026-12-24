const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const winston = require('winston');

const { resetLogFileTransport } = require('../src/logging/logger');

test('clearing logs removes past entries and keeps future file logging enabled', async () => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eod-logger-'));
  const logFile = path.join(projectRoot, 'monitor.log');
  const logger = winston.createLogger({
    format: winston.format.json(),
    transports: [new winston.transports.File({ filename: logFile })],
  });

  try {
    await fs.writeFile(logFile, 'past activity');
    await resetLogFileTransport(logger, logFile);
    await assert.rejects(fs.access(logFile), { code: 'ENOENT' });

    const newTransport = logger.transports[0];
    const logged = new Promise((resolve, reject) => {
      newTransport.once('logged', resolve);
      newTransport.once('error', reject);
    });
    logger.info('new activity');
    await logged;

    const finished = new Promise((resolve) => logger.once('finish', resolve));
    logger.end();
    await finished;
    const contents = await fs.readFile(logFile, 'utf8');
    assert.match(contents, /new activity/);
    assert.doesNotMatch(contents, /past activity/);
  } finally {
    if (!logger.writableEnded) {
      logger.end();
    }
    await fs.rm(projectRoot, { recursive: true, force: true });
  }
});
