"""Atomic tempo (speed) changes for SlowPlay.

Two different timelines are involved when the GStreamer ``pitch`` element is
used:

* **pipeline time** - the timeline reported by ``pipeline.query_position()`` /
  ``query_duration()``.  It is the audio that has been *output* (or is queued at
  the sink); it runs at real time and is expressed in nanoseconds.
* **song time** - the position in the original recording, in seconds.  It does
  not depend on the playback speed.

The player stores ``startPoint`` / ``endPoint`` in *pipeline* nanoseconds, so a
tempo change has to convert the playing position and the loop boundaries from
pipeline time to song time (using the OLD tempo) and back to pipeline time
(using the NEW tempo).  Doing the two conversions in the wrong order - or doing
them in two separate steps while the UI poller is running - makes the loop jump
to the wrong place and can push the loop range past the end of the song.

This module contains the conversion/validation logic as pure functions plus a
small controller (``apply_tempo_change``) that performs the whole update as one
atomic operation on a *player-like* object.  The controller only relies on this
small protocol, so tests can inject a fake player; the real``slowPlayer`` is
one implementation of it.
"""

import math

try:  # package import (``slowplay.tempo_change``)
    from .sp_constants import LOOP_MINIMUM_GAP
except ImportError:  # script/flat import (``import tempo_change``)
    from sp_constants import LOOP_MINIMUM_GAP


NANOSEC = 1000000000

#: Minimum loop length expressed in *pipeline* time (nanoseconds).
#:
#: The song-control routine runs every ``UPDATE_INTERVAL`` milliseconds of real
#: (i.e. pipeline) time, so the loop has to be long enough to be sampled by it.
#: ``LOOP_MINIMUM_GAP`` is already defined in those seconds; unlike the old code
#: we do **not** divide it by the tempo: a fast song would otherwise let a loop
#: through that the poller can never catch.
MIN_LOOP_GAP_PIPELINE = LOOP_MINIMUM_GAP * NANOSEC


class TempoChangeResult:
    """Outcome of a (would-be) atomic tempo change.

    All ``*_song`` values are seconds in the original recording, all ``*_pipe``
    values are pipeline nanoseconds under the *new* tempo.  ``None`` means the
    value is unknown / the loop point is not set.
    """

    __slots__ = (
        "applied",
        "loop_set",
        "loop_applied",
        "warning",
        "old_tempo",
        "new_tempo",
        "position_song",
        "position_pipeline",
        "duration_song",
        "duration_pipeline",
        "start_song",
        "end_song",
        "start_pipeline",
        "end_pipeline",
    )

    def __init__(self, **kwargs):
        for name in self.__slots__:
            setattr(self, name, kwargs.get(name))

    # Handy for debugging and for the human-readable demo script
    def __repr__(self):
        return ("TempoChangeResult(applied={!r}, loop_set={!r}, loop_applied={!r}, "
                "warning={!r}, tempo={!r}->{!r}, position={!r}s/{!r}ns, "
                "loop={!r}s..{!r}s / {!r}ns..{!r}ns, duration={!r}s/{!r}ns)").format(
                    self.applied, self.loop_set, self.loop_applied, self.warning,
                    self.old_tempo, self.new_tempo,
                    self.position_song, self.position_pipeline,
                    self.start_song, self.end_song,
                    self.start_pipeline, self.end_pipeline,
                    self.duration_song, self.duration_pipeline)

    def as_dict(self):
        return {name: getattr(self, name) for name in self.__slots__}


# ---------------------------------------------------------------------------
# Pure conversions
# ---------------------------------------------------------------------------

def pipeline_to_song(pipeline_ns, tempo):
    """Convert pipeline nanoseconds to song seconds using ``tempo``."""
    if pipeline_ns is None or tempo is None or tempo <= 0:
        return None
    return pipeline_ns * tempo / NANOSEC


def song_to_pipeline(song_seconds, tempo):
    """Convert song seconds to pipeline nanoseconds using ``tempo``."""
    if song_seconds is None or tempo is None or tempo <= 0:
        return None
    return song_seconds / tempo * NANOSEC


def _is_set(point):
    """A loop point participates in conversions only when it is a non-negative
    pipeline time.  The UI uses negative sentinels (-2 / -1) for "not set"."""
    return point is not None and point >= 0


def plan_tempo_change(position_pipeline, start_pipeline, end_pipeline,
                      duration_pipeline, old_tempo, new_tempo,
                      min_loop_gap_pipeline=None):
    """Compute (but do not apply) an atomic tempo change.

    Parameters are pipeline nanoseconds (except tempos).  Returns a
    :class:`TempoChangeResult` describing the new pipeline/song values.

    Boundary rules:

    * negative loop points are "not set" and are left untouched;
    * the converted start is clamped to >= 0 and the converted end to
      <= song duration;
    * the converted interval must stay at least ``min_loop_gap_pipeline``
      long.  If the new tempo compresses it below that, the original interval is
      preserved (only re-expressed in the new pipeline units) and
      ``loop_applied`` is ``False`` with a user-facing ``warning``; the loop is
      never silently dropped.
    """
    if min_loop_gap_pipeline is None:
        min_loop_gap_pipeline = MIN_LOOP_GAP_PIPELINE

    result = TempoChangeResult(
        applied=False,
        loop_set=False,
        loop_applied=False,
        warning=None,
        old_tempo=old_tempo,
        new_tempo=new_tempo,
        position_song=None,
        position_pipeline=None,
        duration_song=None,
        duration_pipeline=None,
        start_song=None,
        end_song=None,
        start_pipeline=None,
        end_pipeline=None,
    )

    if new_tempo is None or not math.isfinite(new_tempo) or new_tempo <= 0:
        result.warning = "Invalid playback speed: {}".format(new_tempo)
        return result

    if old_tempo is None or not math.isfinite(old_tempo) or old_tempo <= 0:
        old_tempo = 1.0
        result.old_tempo = old_tempo

    result.applied = True

    # --- position ---------------------------------------------------------
    result.position_song = pipeline_to_song(position_pipeline, old_tempo)
    result.position_pipeline = song_to_pipeline(result.position_song, new_tempo)

    # --- duration (song duration is tempo-independent) --------------------
    result.duration_song = pipeline_to_song(duration_pipeline, old_tempo)
    result.duration_pipeline = song_to_pipeline(result.duration_song, new_tempo)

    # --- loop points ------------------------------------------------------
    start_is_set = _is_set(start_pipeline)
    end_is_set = _is_set(end_pipeline)
    result.loop_set = start_is_set and end_is_set

    max_end = None
    if result.duration_song is not None:
        max_end = song_to_pipeline(result.duration_song, new_tempo)

    if start_is_set:
        result.start_song = pipeline_to_song(start_pipeline, old_tempo)
        result.start_pipeline = song_to_pipeline(result.start_song, new_tempo)
        # A converted start may never be negative (clamped at the song start).
        result.start_pipeline = max(0.0, result.start_pipeline)
        result.start_song = pipeline_to_song(result.start_pipeline, new_tempo)

    if end_is_set:
        result.end_song = pipeline_to_song(end_pipeline, old_tempo)
        result.end_pipeline = song_to_pipeline(result.end_song, new_tempo)
        # A converted end may never pass the end of the song.
        if max_end is not None:
            result.end_pipeline = min(result.end_pipeline, max_end)
            result.end_song = pipeline_to_song(result.end_pipeline, new_tempo)

    if not result.loop_set:
        # Unset (negative) points never anchor the interval and are left
        # untouched by the atomic write.  A single set point is merely
        # re-expressed, with the boundary clamp applied above.
        result.loop_applied = False
        return result

    # Converted, already-clamped interval.
    start_new = result.start_pipeline
    end_new = result.end_pipeline

    if end_new - start_new < min_loop_gap_pipeline:
        # The new speed compressed the loop into an interval the control
        # routine cannot service.  Keep the user's A/B *song* interval
        # unchanged and only re-express it in the new pipeline units; the
        # caller is warned, the loop is not silently dropped.
        result.loop_applied = False
        result.start_pipeline = song_to_pipeline(result.start_song, new_tempo)
        result.end_pipeline = song_to_pipeline(result.end_song, new_tempo)
        result.warning = (
            "Playback speed changed, but the loop range is too short at the "
            "new speed (minimum {:.3f} s of audio). The original loop points "
            "were kept; move them further apart or use a slower speed."
        ).format(min_loop_gap_pipeline / NANOSEC)
        return result

    # Accepted: both boundaries already sit inside the song and the interval
    # is serviceable.
    result.start_pipeline = start_new
    result.end_pipeline = end_new
    result.start_song = pipeline_to_song(start_new, new_tempo)
    result.end_song = pipeline_to_song(end_new, new_tempo)
    result.loop_applied = True
    return result


# ---------------------------------------------------------------------------
# Atomic application on a player-like object
# ---------------------------------------------------------------------------

def apply_tempo_change(player, new_tempo, min_loop_gap_pipeline=None,
                       position_song_fallback=None):
    """Perform an atomic tempo change on ``player``.

    The player object must expose:

    * ``tempo``          - current tempo (float, 1.0 == normal speed)
    * ``startPoint`` / ``endPoint`` - loop points in pipeline nanoseconds,
      negative when unset
    * ``query_position()`` -> pipeline nanoseconds or ``None``
    * ``query_duration()`` -> pipeline nanoseconds or ``None``
    * ``set_speed(tempo)`` - must update both ``tempo`` and the audio backend
    * ``seek_absolute(pipeline_ns)``

    The order is deliberate: every value is read under the old tempo before
    ``set_speed`` is called, then tempo and loop points are written, and a
    single seek is issued with the position converted to the new tempo.  No
    caller should perform additional seeks around this call.
    """
    old_tempo = getattr(player, "tempo", 1.0)
    if old_tempo is None or old_tempo <= 0:
        old_tempo = 1.0

    position_pipeline = player.query_position()
    duration_pipeline = player.query_duration()
    start_pipeline = getattr(player, "startPoint", None)
    end_pipeline = getattr(player, "endPoint", None)

    # If the pipeline cannot report a position (paused-before-first-query,
    # loading, ...) fall back to the last known song position, but only for a
    # media that is actually prepared (duration known) and playable.  This
    # keeps a speed change from seeking into a freshly loaded file.
    if position_pipeline is None and duration_pipeline is not None:
        fallback = position_song_fallback
        if fallback is None:
            fallback = getattr(player, "songPosition", None)
        if (getattr(player, "canPlay", True) and fallback is not None
                and fallback >= 0):
            position_pipeline = song_to_pipeline(float(fallback), old_tempo)

    result = plan_tempo_change(
        position_pipeline=position_pipeline,
        start_pipeline=start_pipeline,
        end_pipeline=end_pipeline,
        duration_pipeline=duration_pipeline,
        old_tempo=old_tempo,
        new_tempo=new_tempo,
        min_loop_gap_pipeline=min_loop_gap_pipeline,
    )

    if not result.applied:
        return result

    # --- atomic write: tempo + both loop points, then a single seek --------
    player.set_speed(result.new_tempo)

    # Only write boundaries that were actually set/converted.  Unset (negative)
    # sentinels are never touched, and a lone set point keeps its (clamped)
    # converted value.
    if result.start_song is not None:
        player.startPoint = result.start_pipeline
    if result.end_song is not None:
        player.endPoint = result.end_pipeline

    if result.position_pipeline is not None:
        player.seek_absolute(result.position_pipeline)

    if result.position_song is not None:
        player.songPosition = result.position_song

    return result
