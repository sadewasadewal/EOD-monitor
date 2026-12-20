# WhatsApp EOD Monitoring Agent

Local-first Windows 11 monitor for one configured WhatsApp group. The monitor
uses WhatsApp Web through the unofficial `whatsapp-web.js` library and runs OCR
locally with Tesseract. No screenshot is uploaded to an AI or OCR service.

## Current safety settings

- The local `.env` has the selected group title configured, but
  `TEST_MODE=true` and `ENABLE_PRODUCTION_MONITORING=false`.
- No WhatsApp session has been started or authenticated by this project.
- Test mode never connects to WhatsApp, reacts, or plays real alarms by default.
- Production mode fails closed if the configured group cannot be resolved to
  exactly one group chat. The group does not need to be open in the WhatsApp UI;
  after QR authentication, the client resolves it from the synced chat list.
- The only outbound WhatsApp action is the requested 👍 reaction on a screenshot
  whose error count is confidently extracted as zero. The app does not send
  text or automated replies.
- Original WhatsApp messages are never modified or deleted.

`whatsapp-web.js` is unofficial and may break when WhatsApp changes its web
client. Automation may also result in account restrictions. The dependency
audit currently reports **17 transitive advisories (12 high, 5 moderate)** that
could not be fixed without a breaking downgrade. Do not start production
monitoring until these advisories are reviewed and resolved.

## Run offline checks

Open PowerShell:

```powershell
Set-Location 'C:\Users\DELL\.copilot\chats\bc6e2573-1720-4ba4-b4ce-2723be30cc08\whatsapp-eod-monitor'
$env:Path += ';C:\Program Files\nodejs;C:\Program Files\Tesseract-OCR'
py -3 -m pip install -r requirements.txt
npm.cmd test
npm.cmd run simulate -- observation
npm.cmd run simulate -- timeout "Timeout Count: 10"
npm.cmd run simulate -- screenshot 0
npm.cmd run simulate -- screenshot missing
npm.cmd start
```

`npm start` stays offline while test mode is enabled. Simulations exercise the
rules without WhatsApp. To deliberately hear a test sound, set
`ENABLE_TEST_ALARMS=true` in `.env`, then run a simulation with an alarm; press
Ctrl+C to stop that simulation. Test alarms are disabled by default.

## Production setup (currently blocked by dependency review)

Do not enable this until the dependency advisories have been addressed. When
you are ready, edit the ignored local `.env` (never commit it):

```dotenv
TEST_MODE=false
ENABLE_PRODUCTION_MONITORING=true
WHATSAPP_GROUP_NAME=YOUR_EXACT_GROUP_TITLE
```

Then start `npm.cmd start` from the project directory. The first run displays a
WhatsApp QR code in the terminal; scan it from your own account's **Linked
Devices** screen. The client stores its local session in `.wwebjs_auth/` and
uses the local Chrome path configured in `.env`. No group needs to be manually
opened. It monitors only the exact configured group title and refuses to
monitor if zero or multiple group chats have that title.

To stop an active alarm while production is running, type `stop` and press
Enter. Press Ctrl+C to stop the monitor. Do not share the QR code or the
`.wwebjs_auth/` session directory.

## Detection and storage behavior

- Observation messages trigger an alarm and a local event record.
- Timeout counts below 10 do not alarm; counts of 10 or more do.
- Screenshots are downloaded for local OCR. EOD ID, Main/Sub EOD State, and
  total, successful, and error process counts are extracted with confidence
  values.
- A missing, invalid, or low-confidence error count is **unknown**, never zero:
  it triggers a review alarm and retains the screenshot locally.
- Nonzero error counts alarm and retain the screenshot. Confident zero counts
  do not alarm and the temporary local image is removed after processing.
- SQLite event history prevents duplicate processing. Local review screenshots
  are retained for `SCREENSHOT_RETENTION_DAYS` (30 by default).
- Logs are in `logs/`; SQLite is in `data/events.sqlite`; review images are in
  `screenshots/`. These runtime files and the WhatsApp session are ignored by
  Git.

## Important files

- `src/index.js`: safe test-mode entry point, simulation commands, startup, and
  graceful shutdown.
- `src/config/settings.js`: environment configuration and production guards.
- `src/whatsapp/client.js`: QR login, persistent local session, group resolution,
  and reconnect handling.
- `src/whatsapp/group-monitor.js`: exact-group filtering, message/media
  processing, duplicate checks, and safe reaction policy.
- `src/detection/`: observation, timeout, and screenshot outcome rules.
- `src/ocr/extractor.py` and `src/ocr/processor.js`: local Tesseract extraction.
- `src/database/database.js`: SQLite event deduplication and history.
- `src/alarms/alarm.js`: Windows alarm playback and stop control.
- `tests/`: synthetic unit tests; no customer or banking screenshots are used.
