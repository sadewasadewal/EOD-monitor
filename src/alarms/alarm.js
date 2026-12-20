const { spawn } = require('node:child_process');

const PATTERNS = {
  alert: '[System.Media.SystemSounds]::Exclamation.Play()',
  review: '[System.Media.SystemSounds]::Asterisk.Play()',
  error: '[System.Media.SystemSounds]::Hand.Play()',
};

function createAlarm(logger) {
  let processHandle = null;
  let activeEventId = null;

  function stop() {
    if (processHandle && !processHandle.killed) {
      processHandle.kill();
    }
    processHandle = null;
    activeEventId = null;
  }

  function play(pattern, eventId) {
    if (!Object.hasOwn(PATTERNS, pattern)) {
      throw new Error(`Unknown alarm pattern: ${pattern}`);
    }
    if (activeEventId === eventId) {
      return false;
    }

    stop();
    const sound = PATTERNS[pattern];
    const command = [
      'while ($true) {',
      `${sound};`,
      'Start-Sleep -Milliseconds 350;',
      'if ($args[0] -eq "review") { Start-Sleep -Milliseconds 500 }',
      '}',
    ].join(' ');
    processHandle = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command, pattern],
      { windowsHide: true, stdio: 'ignore' },
    );
    activeEventId = eventId;
    processHandle.once('error', (error) => {
      const failedEventId = activeEventId;
      processHandle = null;
      activeEventId = null;
      logger?.error('Could not start alarm playback', {
        eventId: failedEventId,
        message: error.message,
      });
    });
    processHandle.once('close', (code) => {
      if (code !== null && code !== 0) {
        logger?.error('Alarm playback process exited unexpectedly', {
          eventId,
          exitCode: code,
        });
      }
    });
    return true;
  }

  return { play, stop };
}

module.exports = { createAlarm };
