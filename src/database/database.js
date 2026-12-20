const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

function openDatabase(databasePath) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const database = new Database(databasePath);
  database.pragma('journal_mode = WAL');
  database.exec(`
    CREATE TABLE IF NOT EXISTS events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      group_name TEXT NOT NULL,
      message_id TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      details_json TEXT NOT NULL
    )
  `);

  const claimEvent = database.prepare(`
    INSERT INTO events (
      event_id, event_type, group_name, message_id, status, created_at, details_json
    ) VALUES (
      @eventId, @eventType, @groupName, @messageId, 'processing', @createdAt, '{}'
    )
    ON CONFLICT(event_id) DO UPDATE SET
      status = 'processing',
      created_at = excluded.created_at
    WHERE events.status = 'failed'
       OR (
         events.status = 'processing'
         AND julianday(events.created_at) < julianday('now', '-5 minutes')
       )
  `);
  const completeEvent = database.prepare(`
    UPDATE events
    SET status = 'completed', details_json = @detailsJson
    WHERE event_id = @eventId
  `);
  const failEvent = database.prepare(`
    UPDATE events SET status = 'failed' WHERE event_id = ?
  `);

  return {
    claimEvent(event) {
      return claimEvent.run({
        ...event,
        createdAt: new Date().toISOString(),
      }).changes === 1;
    },
    completeEvent(eventId, details) {
      completeEvent.run({
        eventId,
        detailsJson: JSON.stringify(details),
      });
    },
    failEvent(eventId) {
      failEvent.run(eventId);
    },
    close() {
      database.close();
    },
  };
}

module.exports = { openDatabase };
