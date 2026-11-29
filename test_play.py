#!/usr/bin/env python
# Local verification for play.py's relay-release and session-cleanup paths.
#
# Runs without Raspberry Pi hardware (and without pygame) by using play.py's
# --fake-gpio and --simulate-playback options.  Covers three scenarios:
#
#   1. playback runs to completion
#   2. playback is cancelled while still playing
#   3. cancel is issued repeatedly (second/third cancel must be a safe no-op)
#
# In every scenario the megaphone relay (GPIO 24) must end up released and
# the session marker must be gone.
#
# Usage:  python test_play.py        (or: python -m unittest test_play -v)
from __future__ import print_function

import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

REPO_DIR = os.path.dirname(os.path.abspath(__file__))
PLAY_PY = os.path.join(REPO_DIR, 'play.py')

RELAY_PIN = 24
RELAY_ON = 0
RELAY_OFF = 1


def read_gpio_log(path):
    events = []
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line:
                events.append(json.loads(line))
    return events


class PlaySession(object):
    """Launches play.py and records a session file, mimicking play.php."""

    def __init__(self, tmpdir, seconds):
        self.session_file = os.path.join(tmpdir, 'session.json')
        self.gpio_log = os.path.join(tmpdir, 'gpio.jsonl')
        cmd = [sys.executable, PLAY_PY, 'fake.wav',
               '--fake-gpio', '--gpio-log', self.gpio_log,
               '--session-file', self.session_file,
               '--simulate-playback', str(seconds)]
        kwargs = {'stdout': subprocess.PIPE, 'stderr': subprocess.PIPE}
        if os.name == 'nt':
            # needed so CTRL_BREAK_EVENT reaches only this process
            kwargs['creationflags'] = subprocess.CREATE_NEW_PROCESS_GROUP
        self.proc = subprocess.Popen(cmd, **kwargs)
        # record the session the way play.php does
        with open(self.session_file, 'w') as f:
            json.dump({'pid': self.proc.pid, 'file': 'fake.wav'}, f)

    def cancel(self):
        """Terminate the playback the way play.php?mode=kill does.
        Safe to call when the process is already gone."""
        if self.proc.poll() is not None:
            return  # nothing running: cancel must be a no-op
        if os.name == 'nt':
            self.proc.send_signal(signal.CTRL_BREAK_EVENT)
        else:
            self.proc.send_signal(signal.SIGTERM)

    def wait(self, timeout=20):
        return self.proc.wait(timeout=timeout)


class PlayTests(unittest.TestCase):

    def setUp(self):
        self.tmpdir = tempfile.mkdtemp(prefix='disturbatron-test-')

    def tearDown(self):
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def assert_relay_released(self, session):
        events = read_gpio_log(session.gpio_log)
        outputs = [e for e in events if e['event'] == 'output']
        # relay was energized for playback ...
        self.assertIn((RELAY_PIN, RELAY_ON),
                      [(e['pin'], e['value']) for e in outputs])
        # ... and the last thing that happened was relay off + cleanup
        self.assertEqual((outputs[-1]['pin'], outputs[-1]['value']),
                         (RELAY_PIN, RELAY_OFF))
        self.assertEqual(events[-1]['event'], 'cleanup')
        # and the session marker is gone
        self.assertFalse(os.path.exists(session.session_file))

    def test_normal_completion_releases_relay(self):
        session = PlaySession(self.tmpdir, seconds=0.5)
        rc = session.wait()
        self.assertEqual(rc, 0)
        self.assert_relay_released(session)

    def test_cancel_mid_play_releases_relay(self):
        session = PlaySession(self.tmpdir, seconds=30)
        time.sleep(1.0)  # let playback get going
        started = time.time()
        session.cancel()
        rc = session.wait()
        elapsed = time.time() - started
        self.assertEqual(rc, 0)
        # must stop promptly, not after the 30 s playback would have ended
        self.assertLess(elapsed, 10)
        self.assert_relay_released(session)

    def test_repeated_cancel_is_safe(self):
        session = PlaySession(self.tmpdir, seconds=30)
        time.sleep(1.0)
        session.cancel()
        rc = session.wait()
        self.assertEqual(rc, 0)
        # cancelling again (and again) must not raise or corrupt anything
        session.cancel()
        session.cancel()
        self.assert_relay_released(session)
        # and a fresh session can start cleanly afterwards
        session2 = PlaySession(self.tmpdir, seconds=0.3)
        self.assertEqual(session2.wait(), 0)
        self.assert_relay_released(session2)


if __name__ == '__main__':
    unittest.main(verbosity=2)
