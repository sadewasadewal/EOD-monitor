const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const test = require('node:test');

const { createAlarm } = require('../src/alarms/alarm');

function createFakeProcess() {
  const child = new EventEmitter();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    child.emit('close', null, 'SIGTERM');
  };
  return child;
}

test('macOS alarm plays and repeats the custom MP3 until stopped', () => {
  const children = [];
  const timers = [];
  const calls = [];
  const logged = [];
  const alarm = createAlarm(
    { info: (...args) => logged.push(args) },
    {
      platform: 'darwin',
      spawnProcess: (...args) => {
        calls.push(args);
        const child = createFakeProcess();
        children.push(child);
        return child;
      },
      setTimer: (callback, delay) => {
        const timer = { callback, delay };
        timers.push(timer);
        return timer;
      },
      clearTimer: () => {},
    },
  );

  assert.equal(alarm.play('error', 'event-1'), true);
  assert.equal(calls[0][0], 'afplay');
  assert.deepEqual(calls[0][1], [
    '-v',
    '0.5',
    path.join(__dirname, '..', 'src', 'alarms', 'alarm.mp3'),
  ]);

  children[0].emit('close', 0);
  assert.equal(timers[0].delay, 350);
  timers[0].callback();
  assert.equal(calls.length, 2);
  assert.deepEqual(logged, [
    [
      'macOS alarm playback started',
      { eventId: 'event-1', pattern: 'error' },
    ],
  ]);

  alarm.stop();
  assert.equal(children[1].killed, true);
});

test('macOS alarm falls back to a system beep if afplay is unavailable', () => {
  const calls = [];
  const afplayChild = createFakeProcess();
  const beepChild = createFakeProcess();
  const alarm = createAlarm(
    {},
    {
      platform: 'darwin',
      spawnProcess: (...args) => {
        calls.push(args);
        return calls.length === 1 ? afplayChild : beepChild;
      },
    },
  );

  assert.equal(alarm.play('error', 'event-fallback'), true);
  afplayChild.emit('error', new Error('afplay not found'));
  assert.equal(calls[1][0], 'osascript');
  assert.deepEqual(calls[1][1], ['-e', 'beep 1']);
  alarm.stop();
  assert.equal(beepChild.killed, true);
});

test('observation alarm plays without a playback-start log', () => {
  const logged = [];
  const child = createFakeProcess();
  const alarm = createAlarm(
    { info: (...args) => logged.push(args) },
    {
      platform: 'darwin',
      spawnProcess: () => child,
    },
  );

  assert.equal(
    alarm.play('alert', 'event-observation', { logPlaybackStart: false }),
    true,
  );
  assert.equal(logged.length, 0);
  alarm.stop();
  assert.equal(child.killed, true);
});

test('Windows alarms use the custom MP3 playback script', () => {
  let spawnCall;
  const child = createFakeProcess();
  const alarm = createAlarm(
    {},
    {
      platform: 'win32',
      spawnProcess: (...args) => {
        spawnCall = args;
        return child;
      },
    },
  );

  assert.equal(alarm.play('error', 'event-2'), true);
  assert.equal(spawnCall[0], 'powershell.exe');
  assert.deepEqual(spawnCall[1].slice(0, 6), [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-STA',
    '-File',
  ]);
  assert.match(spawnCall[1][6], /scripts[/\\]play_alarm\.ps1$/);
  assert.match(spawnCall[1][7], /src[/\\]alarms[/\\]alarm\.mp3$/);
  alarm.stop();
});

test('alarm playback reports unsupported platforms', () => {
  const alarm = createAlarm({}, { platform: 'linux' });

  assert.throws(() => alarm.play('error', 'event-3'), /not supported on linux/);
});

test('Linux host bridge emits alarm start and stop events', () => {
  const events = [];
  const alarm = createAlarm(
    {
      info: (message, details) => events.push({ message, ...details }),
    },
    { platform: 'linux', hostBridge: true },
  );

  assert.equal(alarm.play('review', 'event-4'), true);
  alarm.stop();
  assert.deepEqual(events, [
    {
      message: 'HOST_ALARM_BRIDGE_EVENT',
      action: 'play',
      eventId: 'event-4',
      pattern: 'review',
    },
    {
      message: 'HOST_ALARM_BRIDGE_EVENT',
      action: 'stop',
      eventId: 'event-4',
    },
  ]);
});
