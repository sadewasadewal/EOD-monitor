const { spawn } = require('node:child_process');
const path = require('node:path');

const ALARM_PATTERNS = new Set(['alert', 'review', 'error']);
const ALARM_FILE = path.join(__dirname, 'alarm.mp3');
const WINDOWS_ALARM_SCRIPT = path.resolve(
  __dirname,
  '..',
  '..',
  'scripts',
  'play_alarm.ps1',
);
const REPEAT_DELAY_MS = 350;
const MACOS_ALARM_VOLUME = '0.5';

function createAlarm(
  logger,
  {
    platform = process.platform,
    hostBridge = false,
    spawnProcess = spawn,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  } = {},
) {
  let processHandle = null;
  let activeEventId = null;
  let repeatTimer = null;

  function stop() {
    const stoppedEventId = activeEventId;
    if (repeatTimer !== null) {
      clearTimer(repeatTimer);
      repeatTimer = null;
    }

    const activeProcess = processHandle;
    processHandle = null;
    activeEventId = null;
    if (activeProcess && !activeProcess.killed) {
      activeProcess.kill();
    }
    if (stoppedEventId && hostBridge && platform === 'linux') {
      logger?.info?.('HOST_ALARM_BRIDGE_EVENT', {
        action: 'stop',
        eventId: stoppedEventId,
      });
    }
  }

  function onSpawnError(child, eventId, error) {
    if (processHandle !== child) {
      return;
    }

    processHandle = null;
    activeEventId = null;
    logger?.error?.('Could not start alarm playback', {
      eventId,
      message: error.message,
    });
  }

  function playWindows(eventId) {
    const child = spawnProcess(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-STA',
        '-File',
        WINDOWS_ALARM_SCRIPT,
        ALARM_FILE,
      ],
      { windowsHide: true, stdio: 'ignore' },
    );
    processHandle = child;
    child.once('error', (error) => onSpawnError(child, eventId, error));
    child.once('close', (code) => {
      if (processHandle !== child) {
        return;
      }

      processHandle = null;
      if (code !== null && code !== 0) {
        activeEventId = null;
        logger?.error?.('Alarm playback process exited unexpectedly', {
          eventId,
          exitCode: code,
        });
      }
      if (activeEventId === eventId) {
        repeatTimer = setTimer(() => {
          repeatTimer = null;
          if (activeEventId === eventId) {
            playWindows(eventId);
          }
        }, REPEAT_DELAY_MS);
      }
    });
  }

  function playMacOS(
    pattern,
    eventId,
    { isRepeat = false, logPlaybackStart = true } = {},
  ) {
    const child = spawnProcess(
      'afplay',
      ['-v', MACOS_ALARM_VOLUME, ALARM_FILE],
      { stdio: 'ignore' },
    );
    if (!isRepeat && logPlaybackStart) {
      logger?.info?.('macOS alarm playback started', {
        eventId,
        pattern,
      });
    }
    processHandle = child;
    child.once('error', (error) => {
      if (processHandle !== child) {
        return;
      }
      processHandle = null;
      logger?.error?.('Could not start macOS afplay alarm; using system beep', {
        eventId,
        message: error.message,
      });
      playMacOSBeep(eventId);
    });
    child.once('close', (code) => {
      if (processHandle !== child) {
        return;
      }

      processHandle = null;
      if (code !== null && code !== 0) {
        activeEventId = null;
        logger?.error?.('Alarm playback process exited unexpectedly', {
          eventId,
          exitCode: code,
        });
        return;
      }

      if (activeEventId === eventId) {
        repeatTimer = setTimer(() => {
          repeatTimer = null;
          if (activeEventId === eventId) {
            playMacOS(pattern, eventId, { isRepeat: true, logPlaybackStart });
          }
        }, REPEAT_DELAY_MS);
      }
    });
  }

  function playMacOSBeep(eventId) {
    const child = spawnProcess(
      'osascript',
      ['-e', 'beep 1'],
      { stdio: 'ignore' },
    );
    processHandle = child;
    child.once('error', (error) => onSpawnError(child, eventId, error));
    child.once('close', (code) => {
      if (processHandle !== child) {
        return;
      }
      processHandle = null;
      if (code !== null && code !== 0) {
        activeEventId = null;
        logger?.error?.('macOS system beep alarm failed', {
          eventId,
          exitCode: code,
        });
        return;
      }
      if (activeEventId === eventId) {
        repeatTimer = setTimer(() => {
          repeatTimer = null;
          if (activeEventId === eventId) {
            playMacOSBeep(eventId);
          }
        }, REPEAT_DELAY_MS);
      }
    });
  }

  function play(pattern, eventId, { logPlaybackStart = true } = {}) {
    if (!ALARM_PATTERNS.has(pattern)) {
      throw new Error(`Unknown alarm pattern: ${pattern}`);
    }
    if (activeEventId === eventId) {
      return false;
    }
    if (
      platform !== 'win32' &&
      platform !== 'darwin' &&
      !(hostBridge && platform === 'linux')
    ) {
      throw new Error(`Alarm playback is not supported on ${platform}`);
    }

    stop();
    activeEventId = eventId;
    if (hostBridge && platform === 'linux') {
      logger?.info?.('HOST_ALARM_BRIDGE_EVENT', {
        action: 'play',
        eventId,
        pattern,
      });
      return true;
    }
    if (platform === 'win32') {
      playWindows(eventId);
    } else {
      playMacOS(pattern, eventId, { logPlaybackStart });
    }
    return true;
  }

  return { play, stop };
}

module.exports = { createAlarm };
