#!/usr/bin/env python
# Disturbatron megaphone player.
#
# Plays one audio file through the megaphone, holding the power relay
# (GPIO 24) energized for the duration of playback.  The relay is released
# and the session marker removed on normal completion, on termination
# (SIGTERM/SIGINT/SIGBREAK) and on unexpected errors, so the megaphone can
# never be left powered by a crashed or killed playback.
#
# For testing without Raspberry Pi hardware:
#   python play.py some.wav --fake-gpio --gpio-log gpio.jsonl \
#       --simulate-playback 5 --session-file /tmp/session.json
# (--simulate-playback also avoids the pygame dependency; see test_play.py)
from __future__ import print_function

import argparse
import json
import os
import signal
import sys
import time

DEFAULT_SESSION_FILE = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), '.disturbatron_session.json')

RELAY_ON = 0   # relay board is active-low: 0 energizes the megaphone relay
RELAY_OFF = 1

_stop_requested = False


def _request_stop(signum, frame):
    global _stop_requested
    _stop_requested = True


def install_signal_handlers():
    # SIGBREAK only exists on Windows, where it lets the test suite cancel
    # playback the same way SIGTERM does on the Pi.
    for name in ('SIGTERM', 'SIGINT', 'SIGBREAK'):
        sig = getattr(signal, name, None)
        if sig is not None:
            try:
                signal.signal(sig, _request_stop)
            except (ValueError, OSError, RuntimeError):
                pass


class FakeGPIO(object):
    """Drop-in stand-in for RPi.GPIO, for testing without hardware.

    Every call is logged as one JSON line (to --gpio-log file, or stdout)
    so tests can verify the relay was released and cleanup() ran.
    """
    BCM = 'BCM'
    OUT = 'OUT'

    def __init__(self, log_path=None):
        self.log_path = log_path

    def _log(self, event, **kwargs):
        record = {'event': event, 'time': time.time()}
        record.update(kwargs)
        line = json.dumps(record)
        if self.log_path:
            with open(self.log_path, 'a') as f:
                f.write(line + '\n')
        else:
            print(line)

    def setmode(self, mode):
        self._log('setmode', mode=mode)

    def setup(self, pin, direction):
        self._log('setup', pin=pin, direction=direction)

    def output(self, pin, value):
        self._log('output', pin=pin, value=value)

    def cleanup(self):
        self._log('cleanup')


def get_gpio(fake=False, log_path=None):
    if fake or os.environ.get('DISTURBATRON_FAKE_GPIO'):
        return FakeGPIO(log_path)
    import RPi.GPIO as GPIO
    return GPIO


def release_relay(gpio, pin):
    """De-energize the megaphone relay and reset the GPIO ports.
    Never raises: this runs on every exit path."""
    try:
        gpio.output(pin, RELAY_OFF)
    except Exception:
        pass
    try:
        gpio.cleanup()
    except Exception:
        pass


def clear_session_marker(session_file):
    """Remove the session file, but only if it still refers to this process
    (play.php records the pid of the sudo wrapper, which is our parent, or
    of this process itself).  Never removes a newer session's marker."""
    try:
        if not session_file or not os.path.exists(session_file):
            return
        with open(session_file) as f:
            data = json.load(f)
        if data.get('pid') in (os.getpid(), os.getppid()):
            os.remove(session_file)
    except Exception:
        pass


def play(audio_file, gpio, pin, simulate_seconds=None):
    gpio.output(pin, RELAY_ON)
    if simulate_seconds is not None:
        _simulate_playback(simulate_seconds)
        return
    import pygame
    pygame.mixer.init()
    try:
        pygame.mixer.music.load(audio_file)
        pygame.mixer.music.play()
        while pygame.mixer.music.get_busy() and not _stop_requested:
            time.sleep(0.1)
    finally:
        try:
            pygame.mixer.music.stop()
        except Exception:
            pass
        try:
            pygame.mixer.quit()
        except Exception:
            pass


def _simulate_playback(seconds):
    deadline = time.time() + seconds
    while time.time() < deadline and not _stop_requested:
        time.sleep(0.05)


def main(argv=None):
    parser = argparse.ArgumentParser(
        description='Play an audio file through the Disturbatron megaphone.')
    parser.add_argument('audio_file', help='path of the audio file to play')
    parser.add_argument('--session-file', default=DEFAULT_SESSION_FILE,
                        help='session marker to clear on exit')
    parser.add_argument('--pin', type=int, default=24,
                        help='BCM GPIO pin driving the megaphone relay')
    parser.add_argument('--fake-gpio', action='store_true',
                        help='use a logging fake instead of RPi.GPIO')
    parser.add_argument('--gpio-log', default=None,
                        help='file for fake-GPIO event log (default: stdout)')
    parser.add_argument('--simulate-playback', type=float, default=None,
                        metavar='SECONDS',
                        help='just wait this long instead of using pygame')
    args = parser.parse_args(argv)

    install_signal_handlers()

    gpio = get_gpio(fake=args.fake_gpio, log_path=args.gpio_log)
    gpio.setmode(gpio.BCM)
    gpio.setup(args.pin, gpio.OUT)

    exit_code = 0
    try:
        play(args.audio_file, gpio, args.pin, args.simulate_playback)
    except KeyboardInterrupt:
        pass
    except Exception as exc:
        print('play.py error: %s' % exc, file=sys.stderr)
        exit_code = 1
    finally:
        # runs on normal completion, cancellation and errors alike
        release_relay(gpio, args.pin)
        clear_session_marker(args.session_file)

    if _stop_requested:
        print('playback cancelled')
    return exit_code


if __name__ == '__main__':
    sys.exit(main())
