import json
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path


WINDOWS_SOUNDS = {
    "alert": "Exclamation",
    "review": "Asterisk",
    "error": "Asterisk",
}
MACOS_SOUNDS = {
    "alert": "/System/Library/Sounds/Sosumi.aiff",
    "review": "/System/Library/Sounds/Tink.aiff",
    "error": "/System/Library/Sounds/Basso.aiff",
}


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
    if action == "play" and pattern in WINDOWS_SOUNDS:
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
            sound = WINDOWS_SOUNDS[pattern]
            command = (
                "while ($true) { "
                f"[System.Media.SystemSounds]::{sound}.Play(); "
                "Start-Sleep -Milliseconds 350 }"
            )
            self.process = subprocess.Popen(
                [
                    powershell,
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    command,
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
            sound_path = MACOS_SOUNDS[pattern]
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


def forward_operator_input(process):
    if process.stdin is None:
        return
    try:
        for line in sys.stdin:
            if process.poll() is not None:
                break
            process.stdin.write(line)
            process.stdin.flush()
    except (BrokenPipeError, OSError):
        return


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
    input_thread = threading.Thread(
        target=forward_operator_input,
        args=(process,),
        daemon=True,
    )
    input_thread.start()
    print('Docker monitor started. Type "ok" to silence an alarm.', flush=True)
    try:
        for line in process.stdout:
            print(line, end="", flush=True)
            event = parse_bridge_event(line)
            if event and event["action"] == "play":
                try:
                    alarm.play(event["pattern"])
                except (OSError, RuntimeError) as error:
                    print(f"Host alarm playback failed: {error}", file=sys.stderr)
            elif event and event["action"] == "stop":
                alarm.stop()
        return process.wait()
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
