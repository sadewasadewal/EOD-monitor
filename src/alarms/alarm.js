const { spawn } = require('node:child_process');

const WINDOWS_PATTERNS = {
  alert: '[System.Media.SystemSounds]::Exclamation.Play()',
  review: '[System.Media.SystemSounds]::Asterisk.Play()',
  error: '[System.Media.SystemSounds]::Asterisk.Play()',
};
const MACOS_SOUNDS = {
  alert: '/System/Library/Sounds/Sosumi.aiff',
  review: '/System/Library/Sounds/Tink.aiff',
  error: '/System/Library/Sounds/Basso.aiff',
};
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

  function playWindows(pattern, eventId) {
    const command = [
      'while ($true) {',
      `${WINDOWS_PATTERNS[pattern]};`,
      `Start-Sleep -Milliseconds ${REPEAT_DELAY_MS};`,
      '}',
    ].join(' ');
    const child = spawnProcess(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command, pattern],
      { windowsHide: true, stdio: 'ignore' },
    );
    processHandle = child;
    child.once('error', (error) => onSpawnError(child, eventId, error));
    child.once('close', (code) => {
      if (processHandle !== child) {
        return;
      }

      processHandle = null;
      activeEventId = null;
      if (code !== null && code !== 0) {
        logger?.error?.('Alarm playback process exited unexpectedly', {
          eventId,
          exitCode: code,
        });
      }
    });
  }

  function playMacOS(pattern, eventId) {
    const child = spawnProcess(
      'afplay',
      ['-v', MACOS_ALARM_VOLUME, MACOS_SOUNDS[pattern]],
      { stdio: 'ignore' },
    );
    logger?.info?.('macOS alarm playback started', {
      eventId,
      pattern,
    });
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
            playMacOS(pattern, eventId);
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

  function play(pattern, eventId) {
    if (!Object.hasOwn(WINDOWS_PATTERNS, pattern)) {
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
      playWindows(pattern, eventId);
    } else {
      playMacOS(pattern, eventId);
    }
    return true;
  }

  return { play, stop };
}

module.exports = { createAlarm };
