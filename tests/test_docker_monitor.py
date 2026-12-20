import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.docker_monitor import parse_bridge_event


class DockerMonitorTests(unittest.TestCase):
    def test_reads_host_alarm_event_from_compose_output(self):
        line = (
            'monitor-1 | {"level":"info","message":"HOST_ALARM_BRIDGE_EVENT",'
            '"action":"play","pattern":"review"}'
        )

        self.assertEqual(
            parse_bridge_event(line),
            {"action": "play", "pattern": "review"},
        )

    def test_ignores_non_alarm_and_invalid_events(self):
        self.assertIsNone(parse_bridge_event('{"message":"WhatsApp client ready"}'))
        self.assertIsNone(
            parse_bridge_event(
                '{"message":"HOST_ALARM_BRIDGE_EVENT","action":"play",'
                '"pattern":"unknown"}'
            )
        )
        self.assertIsNone(parse_bridge_event("not JSON"))


if __name__ == "__main__":
    unittest.main()
