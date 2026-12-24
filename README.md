# WhatsApp EOD Monitoring Agent

Local-first Windows 11 and macOS monitor for one configured WhatsApp group.
The monitor uses WhatsApp Web through the unofficial `whatsapp-web.js` library
and runs OCR locally with Tesseract. No screenshot is uploaded to an AI or OCR
service.

## Safety settings

- Production monitoring is the default, but the monitor remains unable to
  connect until `WHATSAPP_GROUP_NAME` is set. Local `.env` and WhatsApp session
  data are not committed.
- Test mode, when explicitly enabled, never connects to WhatsApp, reacts, or
  plays real alarms by default.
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
could not be fixed without a breaking downgrade. Review these advisories before
relying on production monitoring.

## Install

Setup scripts install the project dependencies and create a local Python
virtual environment. They also create `.env` from `.env.example` if needed.
The downloadable `EOD_Monitor.zip` also includes a starter `.env`, copied from
`.env.example`, with no group name or session credentials. The generated
configuration has production enabled; add the exact group title to
`WHATSAPP_GROUP_NAME` before starting. Setup scripts do not overwrite an
existing `.env`.

### Windows 11

Open PowerShell in the project folder and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-windows.ps1
```

The script uses `winget` for Node.js 24, Python, Tesseract, and Chrome. It
recognizes Tesseract installed in its standard Program Files location or
registered Windows install location, even when it is missing from `PATH`.
Windows dependency installation uses the bundled SQLite binary instead of
compiling it, so Visual Studio C++ Build Tools are not required.

### macOS

Install Homebrew first if it is not installed, then run in Terminal:

```sh
bash ./setup-macos.sh
```

The script uses Homebrew for Node.js 24, Python, Tesseract, and Google Chrome.
Both setup scripts install Node and Python packages and run the test suite.
The app automatically uses the project's `.venv` for OCR when present.

## Run offline checks

In the project folder, run:

```sh
npm test
npm run simulate -- observation
npm run simulate -- timeout "Timeout Count: 10"
npm run simulate -- screenshot 0
npm run simulate -- screenshot missing
```

On Windows, use `npm.cmd` instead of `npm` in these commands. Simulations
exercise the rules without connecting to WhatsApp. To hear a test alarm, enable
it for that command:

```powershell
$env:ENABLE_TEST_ALARMS = 'true'
npm.cmd run simulate -- screenshot missing
```

```sh
ENABLE_TEST_ALARMS=true npm run simulate -- screenshot missing
```

The simulation plays `src/alarms/alarm.mp3` until you press Ctrl+C. Test alarms
are disabled by default. Replace that MP3 file to use a different custom tone;
Windows and macOS repeat it until the alarm is stopped.

## Run

Start the app from PowerShell or Terminal:

```powershell
.\start-windows.cmd
```

```sh
./start-macos.command
```

The app opens a local dashboard at `http://127.0.0.1:8765`; monitoring starts
automatically when a group name is already configured. Otherwise, enter the
exact WhatsApp group title in **Monitor settings**, save it, and select **Start
monitoring**. The dashboard displays connection status and the QR code, lets
you start or stop monitoring and silence an alarm, and shows recent activity.
Settings are saved locally in `.env`. Use **Exit** in the dashboard to close
the app. Runtime logs continue to be saved in `logs/monitor.log` and are not
printed to the terminal.

The dashboard is bound to this computer only. WhatsApp messages and screenshots
remain local. Image posts are evaluated by screenshot OCR; caption text does
not independently trigger text alerts.

## Run with Docker

Docker Desktop is required on Windows or macOS. This option runs Node.js,
Chromium, Tesseract, and SQLite inside a Linux container; it does not require
Node.js or Visual Studio Build Tools on the host. A small host-side Python
runner forwards terminal input and plays alarms using the host's native sound,
so Python 3 is required on the host as well.

Create `.env` from `.env.example` if needed and set only
`WHATSAPP_GROUP_NAME` to the exact WhatsApp group title. Production monitoring
is enabled by default, but startup fails closed until a group name is set.
WhatsApp authentication, database, logs, and review screenshots are stored in
local project folders.

Run from the project folder:

```powershell
py -3 .\scripts\docker_monitor.py
```

```sh
python3 ./scripts/docker_monitor.py
```

The runner builds the image and opens the same local dashboard. Chromium runs
in a virtual display inside the container. Use the dashboard to scan the
WhatsApp QR code, manage monitoring, and silence alarms; logs are not streamed
to the terminal. Press Ctrl+C or select **Exit** to stop the app.

## Production setup (requires dependency review)

The current dependency audit reports **17 transitive advisories (12 high,
5 moderate)**. Review these advisories before relying on production monitoring.
The generated local `.env` (never commit it) is production-ready; add the exact
group name:

```dotenv
WHATSAPP_GROUP_NAME=YOUR_EXACT_GROUP_TITLE
```

Set `WHATSAPP_GROUP_NAME` to the exact group title. If you already had a local
`.env` from an older test-mode release, also set `TEST_MODE=false` and
`ENABLE_PRODUCTION_MONITORING=true` once. Then start the app with
`./start-macos.command` or `.\start-windows.cmd`. On first use, the dashboard
shows a WhatsApp QR code; scan it from your own account's **Linked devices**
screen. The client stores its local session in
`.wwebjs_auth/` and uses the configured Chrome path if needed. No group needs to
be manually opened. It monitors only the exact configured group title and
refuses to monitor if zero or multiple group chats have that title.

Use **Silence alarm** to stop an active alarm and **Exit** to stop the app.
With `LOGOUT_ON_SHUTDOWN=false`, the linked session is retained for the next
run; set it to `true` to log out on shutdown.

## Detection and storage behavior

- Observation Alert messages trigger an alarm and a local event record.
- Hourly CEFT reports alarm when either `Core Timeout` count is 10 or more;
  reports where both counts are below 10 do not alarm.
- Other timeout counts below 10 do not alarm; counts of 10 or more do.
- Screenshots are downloaded for local OCR. EOD ID, Main/Sub EOD State, and
  total, successful, and error process counts are extracted with confidence
  values. A zoomed summary-area pass helps recover small Windows-rendered
  counts; ambiguous readings still remain unknown.
- A missing, invalid, or low-confidence error count is **unknown**, never zero:
  it triggers the error alarm and retains the screenshot locally for review.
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
- `src/dashboard/`: local web dashboard and monitor controls.
- `src/monitor/controller.js`: monitor lifecycle and WhatsApp connection state.
- `src/config/settings.js`: environment configuration and production guards.
- `src/whatsapp/client.js`: QR login, persistent local session, group resolution,
  and reconnect handling.
- `src/whatsapp/group-monitor.js`: exact-group filtering, message/media
  processing, duplicate checks, and safe reaction policy.
- `src/detection/`: observation, timeout, and screenshot outcome rules.
- `src/ocr/extractor.py` and `src/ocr/processor.js`: local Tesseract extraction.
- `src/database/database.js`: SQLite event deduplication and history.
- `src/alarms/alarm.js`: Windows/macOS alarm playback and stop control.
- `tests/`: synthetic unit tests; no customer or banking screenshots are used.
