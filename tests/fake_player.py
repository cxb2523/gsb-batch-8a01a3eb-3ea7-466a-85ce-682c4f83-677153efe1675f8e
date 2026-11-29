"""Deterministic, dependency-free fakes for exercising SlowPlay without a
sound card or a GStreamer installation.

``FakeBackend`` mimics the parts of ``GstBackend`` that ``slowPlayer`` uses.
It models the two timelines explicitly:

* ``song_secs``     - seconds into the recording ("logical" position);
* ``pipeline_ns``   - nanoseconds the pipeline reports, advancing at ``tempo``
  song seconds per second, exactly like the real ``pitch`` element behind a
  ``playbin3`` (whose duration likewise shrinks as the tempo rises).

``FakePlayer`` is the object used by the tests: it stores loop points in
pipeline nanoseconds, exposes ``change_tempo`` and can be advanced by a fixed
amount of pipeline time so loop jumps can be observed.
"""

try:
    from slowplay.tempo_change import (apply_tempo_change, pipeline_to_song,
                                       song_to_pipeline)
except ImportError:  # tests run with the repo root on sys.path
    from tempo_change import (apply_tempo_change, pipeline_to_song,
                              song_to_pipeline)


NANOSEC = 1000000000


class FakeBackend:
    def __init__(self, tempo=1.0):
        self.tempo = tempo
        self.pipeline_ns = 0.0
        self.song_secs = 0.0
        self.duration_song = None
        self.seek_calls = []
        self.loaded_uri = None
        self.is_playing = False
        self.volume = 1.0
        self.pitch = 1.0
        self.tempo_history = []

    # --- queries ---------------------------------------------------------
    def query_position(self):
        return int(round(self.pipeline_ns))

    def query_duration(self):
        if self.duration_song is None:
            return None
        return int(round(song_to_pipeline(self.duration_song, self.tempo)))

    def query_percentage(self):
        duration = self.query_duration()
        if not duration:
            return None
        return int(self.pipeline_ns * 1000000 / duration)

    def get_state(self):
        return (None, None, None)

    # --- playback --------------------------------------------------------
    def seek(self, new_pos_ns):
        self.seek_calls.append(new_pos_ns)
        self.pipeline_ns = float(new_pos_ns)
        self.song_secs = pipeline_to_song(new_pos_ns, self.tempo)
        return True

    def set_tempo(self, tempo):
        # The pipeline keeps its real-time position; the song position it
        # corresponds to is deliberately *not* recomputed here, mirroring the
        # real element where only the widgets/caller re-derive song time.
        self.tempo = tempo
        self.tempo_history.append(tempo)

    def get_tempo(self):
        return self.tempo

    def set_pitch(self, pitch):
        self.pitch = pitch

    def get_pitch(self):
        return self.pitch

    def set_volume(self, volume):
        self.volume = volume

    def load(self, uri):
        self.loaded_uri = uri
        self.pipeline_ns = 0.0
        self.song_secs = 0.0

    def play(self):
        self.is_playing = True

    def pause(self):
        self.is_playing = False

    def stop(self):
        self.is_playing = False

    # --- time travel -----------------------------------------------------
    def advance_pipeline(self, delta_ns):
        """Advance the pipeline by ``delta_ns`` of real/pipeline time."""
        self.pipeline_ns += delta_ns
        self.song_secs += delta_ns * self.tempo / NANOSEC

    def advance_song(self, delta_secs):
        """Advance by song seconds, respecting the current tempo."""
        self.song_secs += delta_secs
        self.pipeline_ns += song_to_pipeline(delta_secs, self.tempo)


class FakePlayer:
    """Minimal player implementing the same contract as ``slowPlayer``."""

    def __init__(self, duration_song_secs=None, tempo=1.0, backend=None):
        self.backend = backend or FakeBackend(tempo=tempo)
        self.tempo = tempo
        self.startPoint = -2      # pipeline ns, negative == unset
        self.endPoint = -1
        self.loopEnabled = False
        self.canPlay = True
        self.songPosition = 0.0
        self.isPlaying = False
        if duration_song_secs is not None:
            self.set_duration(duration_song_secs)

    # --- setup helpers ---------------------------------------------------
    def set_duration(self, duration_song_secs):
        self.backend.duration_song = duration_song_secs

    def set_position_song(self, song_secs):
        self.backend.song_secs = song_secs
        self.backend.pipeline_ns = song_to_pipeline(song_secs, self.tempo)
        self.songPosition = song_secs

    def set_loop_song(self, start_secs, end_secs):
        self.startPoint = song_to_pipeline(start_secs, self.tempo)
        self.endPoint = song_to_pipeline(end_secs, self.tempo)

    def loop_song(self):
        """Loop in song seconds (``None`` per-boundary when unset)."""
        start = self.song_time(self.startPoint) if self.startPoint >= 0 else None
        end = self.song_time(self.endPoint) if self.endPoint >= 0 else None
        return start, end

    # --- player protocol -------------------------------------------------
    def query_position(self):
        return self.backend.query_position()

    def query_duration(self):
        return self.backend.query_duration()

    def set_speed(self, tempo):
        self.tempo = tempo
        self.backend.set_tempo(tempo)

    def seek_absolute(self, pos_ns):
        self.backend.seek(pos_ns)

    def song_time(self, pipeline_ns):
        return pipeline_to_song(pipeline_ns, self.tempo)

    def pipeline_time(self, song_secs):
        return song_to_pipeline(song_secs, self.tempo)

    def change_tempo(self, new_tempo, min_loop_gap_pipeline=None):
        return apply_tempo_change(self, new_tempo,
                                  min_loop_gap_pipeline=min_loop_gap_pipeline)
