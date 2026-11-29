"""End-to-end-ish tests through the *real* ``slowPlayer`` class.

GStreamer is not required: a ``FakeBackend`` is injected through the
``backend=`` constructor argument, so the player's own ``change_tempo`` (the
single entry point used by the GUI) is exercised without a sound card.
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from slowplay.player import slowPlayer
from tests.fake_player import FakeBackend, NANOSEC


def make_player(duration_song=120.0, tempo=1.0):
    backend = FakeBackend(tempo=tempo)
    backend.duration_song = duration_song
    player = slowPlayer(backend=backend)
    player.canPlay = True
    player.set_speed(tempo)
    return player, backend


class TestRealPlayerChangeTempo(unittest.TestCase):
    def test_normal_change_through_player(self):
        player, backend = make_player()
        player.startPoint = 20 * NANOSEC
        player.endPoint = 60 * NANOSEC
        backend.pipeline_ns = 40 * NANOSEC
        backend.song_secs = 40.0

        result = player.change_tempo(0.5)

        self.assertTrue(result.applied)
        self.assertTrue(result.loop_applied)
        self.assertAlmostEqual(player.song_time(player.query_position()), 40.0)
        self.assertAlmostEqual(player.song_time(player.startPoint), 20.0)
        self.assertAlmostEqual(player.song_time(player.endPoint), 60.0)
        self.assertEqual(len(backend.seek_calls), 1)
        self.assertAlmostEqual(player.tempo, 0.5)
        self.assertAlmostEqual(backend.tempo, 0.5)

    def test_loop_jump_target_after_speed_change(self):
        player, backend = make_player()
        player.startPoint = 20 * NANOSEC
        player.endPoint = 60 * NANOSEC
        backend.pipeline_ns = 40 * NANOSEC
        player.change_tempo(0.5)

        # Push the pipeline just past the converted loop end.
        backend.pipeline_ns = player.endPoint + NANOSEC
        target = player.loop_jump_target()
        self.assertEqual(target, player.startPoint)
        self.assertAlmostEqual(player.song_time(target), 20.0)

    def test_jump_not_triggered_inside_loop(self):
        player, backend = make_player()
        player.startPoint = 20 * NANOSEC
        player.endPoint = 60 * NANOSEC
        backend.pipeline_ns = 40 * NANOSEC
        player.change_tempo(0.5)
        self.assertIsNone(player.loop_jump_target())

    def test_unset_loop_points_untouched(self):
        player, backend = make_player()
        player.startPoint = -2
        player.endPoint = -1
        backend.pipeline_ns = 30 * NANOSEC

        result = player.change_tempo(0.5)

        self.assertTrue(result.applied)
        self.assertFalse(result.loop_set)
        self.assertEqual(player.startPoint, -2)
        self.assertEqual(player.endPoint, -1)
        self.assertAlmostEqual(player.song_time(player.query_position()), 30.0)
        self.assertEqual(len(backend.seek_calls), 1)

    def test_out_of_range_keeps_loop_and_warns(self):
        player, backend = make_player()
        player.startPoint = 10 * NANOSEC
        player.endPoint = int(10.10 * NANOSEC)
        backend.pipeline_ns = 10 * NANOSEC

        result = player.change_tempo(1.5)

        self.assertTrue(result.applied)
        self.assertFalse(result.loop_applied)
        self.assertIsNotNone(result.warning)
        self.assertAlmostEqual(player.song_time(player.startPoint), 10.0)
        self.assertAlmostEqual(player.song_time(player.endPoint), 10.10)

    def test_change_tempo_ignores_unprepared_position(self):
        """A speed change before playback starts must not seek."""
        player, backend = make_player()
        player.startPoint = 0
        player.endPoint = 60 * NANOSEC
        # Backend reports no position at all.
        backend.query_position = lambda: None
        player.canPlay = False
        player.songPosition = 0.0

        result = player.change_tempo(0.5)
        self.assertTrue(result.applied)
        self.assertEqual(backend.seek_calls, [])


if __name__ == "__main__":
    unittest.main()
