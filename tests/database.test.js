const assert = require('node:assert/strict');
const test = require('node:test');

const { openDatabase } = require('../src/database/database');

test('SQLite event claims persist deduplication through completion', () => {
  const database = openDatabase(':memory:');
  const event = {
    eventId: 'group-id:message-id:screenshot',
    eventType: 'screenshot',
    groupName: 'Synthetic group',
    messageId: 'message-id',
  };

  try {
    assert.equal(database.claimEvent(event), true);
    database.completeEvent(event.eventId, { errorProcessCount: 0 });
    assert.equal(database.claimEvent(event), false);
  } finally {
    database.close();
  }
});
