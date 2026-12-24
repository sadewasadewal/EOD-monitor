import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path


ALARM_PATTERNS = {"alert", "review", "error"}
PROJECT_ROOT = Path(__file__).resolve().parents[1]
ALARM_FILE = PROJECT_ROOT / "src" / "alarms" / "alarm.mp3"
WINDOWS_ALARM_SCRIPT = PROJECT_ROOT / "scripts" / "play_alarm.ps1"


def parse_bridge_event(line):
    payload_text = line.strip()
    if " | " in payload_text:
        payload_text = payload_text.rsplit(" | ", 1)[-1]
    try:
        payload = json.loads(payload_text)
    except json.JSONDecodeError:
        return None

    if (
        not isinstance(payload, dict)
        or payload.get("message") != "HOST_ALARM_BRIDGE_EVENT"
    ):
        return None

    action = payload.get("action")
    if action == "stop":
        return {"action": action}
    pattern = payload.get("pattern")
    if action == "play" and pattern in ALARM_PATTERNS:
        return {"action": action, "pattern": pattern}
    return None


class HostAlarm:
    def __init__(self):
        self.process = None
        self.stop_event = None
        self.thread = None

    def stop(self):
        if self.stop_event:
            self.stop_event.set()
        process = self.process
        self.process = None
        if process and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=2)
        self.thread = None
        self.stop_event = None

    def play(self, pattern):
        self.stop()
        if os.name == "nt":
            powershell = shutil.which("powershell.exe")
            if not powershell:
                raise RuntimeError("powershell.exe was not found on PATH")
            self.process = subprocess.Popen(
                [
                    powershell,
                    "-NoProfile",
                    "-NonInteractive",
                    "-STA",
                    "-File",
                    str(WINDOWS_ALARM_SCRIPT),
                    str(ALARM_FILE),
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        elif sys.platform == "darwin":
            if not shutil.which("afplay"):
                raise RuntimeError("afplay was not found on PATH")
            stop_event = threading.Event()
            self.stop_event = stop_event
            sound_path = str(ALARM_FILE)
            self.thread = threading.Thread(
                target=self._play_macos_loop,
                args=(sound_path, stop_event),
                daemon=True,
            )
            self.thread.start()
        else:
            raise RuntimeError(f"Host alarm playback is unsupported on {sys.platform}")

    def _play_macos_loop(self, sound_path, stop_event):
        while not stop_event.is_set():
            process = subprocess.Popen(
                ["afplay", "-v", "0.5", sound_path],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            self.process = process
            while process.poll() is None:
                if stop_event.wait(0.1):
                    process.terminate()
                    break
            process.wait()
            if not stop_event.wait(0.35):
                continue


def forward_alarm_events(process, alarm):
    if process.stdout is None:
        return
    for line in process.stdout:
        event = parse_bridge_event(line)
        if event and event["action"] == "play":
            try:
                alarm.play(event["pattern"])
            except (OSError, RuntimeError) as error:
                print(f"Host alarm playback failed: {error}", file=sys.stderr)
        elif event and event["action"] == "stop":
            alarm.stop()


def run():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")
    command = [
        "docker",
        "compose",
        "--ansi",
        "never",
        "run",
        "--build",
        "--rm",
        "--no-TTY",
        "monitor",
    ]
    try:
        process = subprocess.Popen(
            command,
            cwd=Path(__file__).resolve().parents[1],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
    except FileNotFoundError as error:
        print(f"Could not start Docker Compose: {error}", file=sys.stderr)
        return 1

    alarm = HostAlarm()
    output_thread = threading.Thread(
        target=forward_alarm_events,
        args=(process, alarm),
        daemon=True,
    )
    output_thread.start()
    dashboard_url = "http://127.0.0.1:8765"
    try:
        deadline = time.monotonic() + 300
        dashboard_ready = False
        while process.poll() is None and time.monotonic() < deadline:
            try:
                with urllib.request.urlopen(dashboard_url, timeout=1) as response:
                    if response.status == 200:
                        webbrowser.open(dashboard_url)
                        print(f"EOD Monitor dashboard: {dashboard_url}", flush=True)
                        dashboard_ready = True
                        break
            except (OSError, urllib.error.URLError):
                time.sleep(0.5)
        if not dashboard_ready and process.poll() is None:
            print(
                'Dashboard did not start within 5 minutes. Check logs/monitor.log.',
                file=sys.stderr,
            )
            process.terminate()
        exit_code = process.wait()
        if not dashboard_ready and exit_code != 0:
            print(
                f'Docker monitor exited with code {exit_code} before the dashboard was ready.',
                file=sys.stderr,
            )
        return exit_code
    except KeyboardInterrupt:
        process.terminate()
        return 130
    finally:
        alarm.stop()
        if process.poll() is None:
            process.terminate()
            process.wait()


if __name__ == "__main__":
    raise SystemExit(run())
