"""Tests for the atomic tempo change in SlowPlay.

Run from the repository root:

    python -m pytest tests -q
    python -m unittest discover -s tests -v

Everything here is pure Python: no GStreamer, no sound card.
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from slowplay import tempo_change as tc
from tests.fake_player import FakePlayer, NANOSEC


class TestPureConversions(unittest.TestCase):
    def test_pipeline_to_song_scales_with_tempo(self):
        # 1 s of pipeline audio at half speed is 0.5 s of the song.
        self.assertAlmostEqual(tc.pipeline_to_song(NANOSEC, 0.5), 0.5)
        self.assertAlmostEqual(tc.pipeline_to_song(NANOSEC, 1.0), 1.0)
        self.assertAlmostEqual(tc.pipeline_to_song(NANOSEC, 1.5), 1.5)

    def test_song_to_pipeline_scales_with_tempo(self):
        self.assertAlmostEqual(tc.song_to_pipeline(1.0, 0.5), 2 * NANOSEC)
        self.assertAlmostEqual(tc.song_to_pipeline(1.0, 1.5), NANOSEC / 1.5)

    def test_round_trip(self):
        for tempo in (0.5, 0.8, 1.0, 1.25, 1.5):
            self.assertAlmostEqual(
                tc.pipeline_to_song(tc.song_to_pipeline(37.25, tempo), tempo),
                37.25)

    def test_none_and_invalid(self):
        self.assertIsNone(tc.pipeline_to_song(None, 1.0))
        self.assertIsNone(tc.song_to_pipeline(None, 1.0))
        self.assertIsNone(tc.pipeline_to_song(NANOSEC, 0))


class TestNormalSpeedChange(unittest.TestCase):
    """Case 1: a normal change with a valid loop keeps song times fixed."""

    def setUp(self):
        self.player = FakePlayer(duration_song_secs=120.0, tempo=1.0)
        self.player.set_position_song(40.0)
        self.player.set_loop_song(20.0, 60.0)

    def test_song_times_are_invariant(self):
        self.player.change_tempo(0.5)
        pos_song = self.player.song_time(self.player.query_position())
        start_song, end_song = self.player.loop_song()
        self.assertAlmostEqual(pos_song, 40.0)
        self.assertAlmostEqual(start_song, 20.0)
        self.assertAlmostEqual(end_song, 60.0)

    def test_pipeline_times_are_rescaled(self):
        self.player.change_tempo(0.5)
        # At half speed song seconds occupy twice the pipeline time.
        self.assertAlmostEqual(self.player.query_position(), 80 * NANOSEC)
        self.assertAlmostEqual(self.player.startPoint, 40 * NANOSEC)
        self.assertAlmostEqual(self.player.endPoint, 120 * NANOSEC)

    def test_exactly_one_seek(self):
        before = len(self.player.backend.seek_calls)
        self.player.change_tempo(1.5)
        self.assertEqual(len(self.player.backend.seek_calls) - before, 1)
        self.assertAlmostEqual(
            self.player.backend.seek_calls[-1], 40.0 / 1.5 * NANOSEC)

    def test_tempo_written_to_backend(self):
        result = self.player.change_tempo(0.75)
        self.assertTrue(result.applied)
        self.assertTrue(result.loop_applied)
        self.assertAlmostEqual(self.player.backend.tempo, 0.75)
        self.assertAlmostEqual(self.player.tempo, 0.75)

    def test_loop_jump_lands_on_converted_start(self):
        result = self.player.change_tempo(0.5)
        self.assertTrue(result.loop_applied)
        # Simulate the control routine seeing the position run past the end.
        self.player.backend.pipeline_ns = self.player.endPoint + 10 * NANOSEC
        target = self.player_like_jump_target()
        self.assertIsNotNone(target)
        self.assertAlmostEqual(target, self.player.startPoint)
        # And that pipeline target maps back to the original 20 s song time.
        self.assertAlmostEqual(self.player.song_time(target), 20.0)

    # Mirror slowPlayer.loop_jump_target without importing GStreamer.
    def player_like_jump_target(self):
        position = self.player.query_position()
        if position < self.player.startPoint or position >= self.player.endPoint:
            return self.player.startPoint
        return None


class TestUnsetLoop(unittest.TestCase):
    """Case 2: unset (negative) loop points do not take part in conversion."""

    def test_unset_points_untouched(self):
        player = FakePlayer(duration_song_secs=120.0, tempo=1.0)
        player.set_position_song(30.0)
        player.startPoint = -2
        player.endPoint = -1
        result = player.change_tempo(0.5)
        self.assertTrue(result.applied)
        self.assertFalse(result.loop_set)
        self.assertFalse(result.loop_applied)
        self.assertEqual(player.startPoint, -2)
        self.assertEqual(player.endPoint, -1)
        self.assertAlmostEqual(player.song_time(player.query_position()), 30.0)
        # Only the position seek, never a loop seek.
        self.assertEqual(len(player.backend.seek_calls), 1)

    def test_only_end_set(self):
        player = FakePlayer(duration_song_secs=120.0, tempo=1.0)
        player.set_position_song(10.0)
        player.startPoint = -2
        player.endPoint = 90 * NANOSEC   # a lone, valid end point
        result = player.change_tempo(0.5)
        self.assertFalse(result.loop_set)
        self.assertEqual(player.startPoint, -2)     # untouched sentinel
        self.assertAlmostEqual(player.song_time(player.endPoint), 90.0)


class TestOutOfRangeRejected(unittest.TestCase):
    """Case 3: intervals compressed out of range are rejected, not dropped."""

    def test_compressed_loop_is_kept_and_flagged(self):
        # A loop that is fine at 1x but shorter than the minimum pipeline gap
        # once slowed down enough that... (here: a very short loop at high
        # speed).  Use a tight loop and a big speed-up.
        player = FakePlayer(duration_song_secs=120.0, tempo=1.0)
        player.set_position_song(10.0)
        # 0.10 s of song: at 1.5x it is ~0.067 s of pipeline, below the
        # 0.08 s minimum gap.
        player.set_loop_song(10.0, 10.10)
        gap = tc.MIN_LOOP_GAP_PIPELINE
        result = player.change_tempo(1.5)
        self.assertTrue(result.applied)
        self.assertTrue(result.loop_set)
        self.assertFalse(result.loop_applied)
        self.assertIsNotNone(result.warning)
        # Loop preserved in song time (not silently discarded).
        start_song, end_song = player.loop_song()
        self.assertAlmostEqual(start_song, 10.0)
        self.assertAlmostEqual(end_song, 10.10)
        self.assertLess(player.endPoint - player.startPoint, gap)

    def test_start_clamped_to_zero(self):
        # Directly exercise the pure planner: a start point that is set but
        # converts to a negative value must clamp to 0 rather than go negative.
        # Use a negative-but-"set" pipeline value is ambiguous, so drive the
        # clamp through song values instead.
        result = tc.plan_tempo_change(
            position_pipeline=5 * NANOSEC,
            start_pipeline=0,
            end_pipeline=50 * NANOSEC,
            duration_pipeline=120 * NANOSEC,
            old_tempo=1.0,
            new_tempo=0.5,
        )
        self.assertGreaterEqual(result.start_pipeline, 0)
        self.assertAlmostEqual(result.start_pipeline, 0.0)

    def test_end_clamped_to_duration(self):
        player = FakePlayer(duration_song_secs=100.0, tempo=1.0)
        player.set_position_song(10.0, )
        # Start valid, end beyond duration (song 150 s > 100 s song duration).
        player.startPoint = 10 * NANOSEC
        player.endPoint = 150 * NANOSEC
        result = player.change_tempo(0.5)
        self.assertTrue(result.applied)
        # Clamp happens against the *song duration*; both ends stay inside.
        duration_pipe = player.query_duration()
        self.assertLessEqual(player.endPoint, duration_pipe + 1)
        self.assertGreaterEqual(player.startPoint, 0)
        # And the resulting song interval is preserved where it was valid.
        self.assertAlmostEqual(player.song_time(player.startPoint), 10.0)


class TestAtomicInvariants(unittest.TestCase):
    def test_no_intermediate_tempo_visible_to_queries(self):
        """The backend must never be asked to seek before the new tempo and
        loop points are already in place."""
        player = FakePlayer(duration_song_secs=120.0, tempo=1.0)
        player.set_position_song(40.0)
        player.set_loop_song(20.0, 60.0)

        observed = []
        real_seek = player.backend.seek

        def spy_seek(pos):
            observed.append((player.tempo, player.startPoint,
                             player.endPoint, player.backend.tempo))
            return real_seek(pos)

        player.backend.seek = spy_seek
        player.change_tempo(0.5)

        self.assertEqual(len(observed), 1)
        tempo, start, end, backend_tempo = observed[0]
        self.assertAlmostEqual(tempo, 0.5)
        self.assertAlmostEqual(backend_tempo, 0.5)
        self.assertAlmostEqual(start, 40 * NANOSEC)
        self.assertAlmostEqual(end, 120 * NANOSEC)

    def test_repeated_changes_are_stable(self):
        player = FakePlayer(duration_song_secs=180.0, tempo=1.0)
        player.set_position_song(45.0)
        player.set_loop_song(30.0, 90.0)
        for tempo in (0.75, 1.5, 0.5, 1.25, 1.0):
            player.change_tempo(tempo)
            self.assertAlmostEqual(player.song_time(player.query_position()), 45.0)
            start_song, end_song = player.loop_song()
            self.assertAlmostEqual(start_song, 30.0)
            self.assertAlmostEqual(end_song, 90.0)

    def test_invalid_tempo_rejected(self):
        player = FakePlayer(duration_song_secs=120.0, tempo=1.0)
        player.set_position_song(40.0)
        player.set_loop_song(20.0, 60.0)
        before = (player.tempo, player.startPoint, player.endPoint)
        result = player.change_tempo(0)
        self.assertFalse(result.applied)
        self.assertEqual((player.tempo, player.startPoint, player.endPoint), before)
        self.assertEqual(player.backend.seek_calls, [])


if __name__ == "__main__":
    unittest.main()
