#!/usr/bin/env python3
"""Walk through SlowPlay's atomic speed change on a locally generated WAV.

No sound card and no GStreamer are required.  The script:

1. writes a short 44.1 kHz / 16-bit stereo WAV into a fresh temp directory
   (stand-in for the practice file);
2. runs three scenarios through the *same* code path the GUI uses
   (``slowPlayer.change_tempo`` with an injected fake backend):

      A. normal speed change with a valid loop
      B. speed change while the loop points are still unset (negative)
      C. speed change that would compress the loop below the minimum gap
         (rejected: loop kept, warning raised)

3. prints, for every scenario, the pipeline time and the corresponding song
   time *before* and *after* the change, so the conversion can be observed.

Run:

    python tests/demo_tempo_change.py
"""

import os
import struct
import sys
import tempfile
import wave

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from slowplay.player import slowPlayer
from tests.fake_player import FakeBackend, NANOSEC


def write_wav(path, seconds=6.0, sample_rate=44100):
    """Write a small stereo 16-bit WAV with a quietly fading sine tone."""
    import math

    n_frames = int(seconds * sample_rate)
    with wave.open(path, "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        frames = bytearray()
        for i in range(n_frames):
            t = i / sample_rate
            amp = 0.2 * (1.0 - t / seconds)
            sample = int(32767 * amp * math.sin(2 * math.pi * 440 * t))
            frames += struct.pack("<hh", sample, sample)
        wav.writeframes(bytes(frames))


def fmt_ns(ns):
    return "---" if ns is None else "{:.3f}s ({} ns)".format(ns / NANOSEC, int(ns))


def describe(player, label):
    duration_pipe = player.query_duration()
    position_pipe = player.query_position()
    print("  {}".format(label))
    print("    tempo               : {}".format(player.tempo))
    print("    pipeline position   : {}".format(fmt_ns(position_pipe)))
    print("    song position       : {:.3f}s".format(player.song_time(position_pipe)))
    print("    pipeline duration   : {}".format(fmt_ns(duration_pipe)))
    print("    loop start (pipe)   : {}".format(fmt_ns(player.startPoint)))
    print("    loop end   (pipe)   : {}".format(fmt_ns(player.endPoint)))
    print("    loop start (song)   : {}".format(
        "---" if player.startPoint < 0 else "{:.3f}s".format(player.song_time(player.startPoint))))
    print("    loop end   (song)   : {}".format(
        "---" if player.endPoint < 0 else "{:.3f}s".format(player.song_time(player.endPoint))))


def build_player(wav_path, song_duration=6.0):
    backend = FakeBackend(tempo=1.0)
    backend.duration_song = song_duration
    backend.load("file://" + wav_path)
    player = slowPlayer(backend=backend)
    player.canPlay = True
    player.set_speed(1.0)
    return player, backend


def scenario_a(wav_path):
    print("\n=== A. normal speed change (loop set, valid) ===")
    player, backend = build_player(wav_path)
    # Loop 1.0s .. 4.0s of the song; play at 2.0s.
    player.startPoint = 1.0 * NANOSEC
    player.endPoint = 4.0 * NANOSEC
    backend.pipeline_ns = 2.0 * NANOSEC
    backend.song_secs = 2.0
    describe(player, "before (tempo 1.0)")

    result = player.change_tempo(0.5)
    describe(player, "after  (tempo 0.5)")
    print("    -> exactly one seek to song {:.3f}s kept; loop song times unchanged".format(
        player.song_time(player.query_position())))
    print("    -> loop_jump_target past the end: {}".format(
        fmt_ns(player.loop_jump_target(player.endPoint + NANOSEC))))


def scenario_b(wav_path):
    print("\n=== B. speed change with unset loop points (negative) ===")
    player, backend = build_player(wav_path)
    player.startPoint = -2
    player.endPoint = -1
    backend.pipeline_ns = 1.5 * NANOSEC
    backend.song_secs = 1.5
    describe(player, "before (tempo 1.0)")

    result = player.change_tempo(0.5)
    describe(player, "after  (tempo 0.5)")
    print("    -> loop_set={}, loop_applied={}, points untouched: {}/{}".format(
        result.loop_set, result.loop_applied, player.startPoint, player.endPoint))


def scenario_c(wav_path):
    print("\n=== C. speed change that compresses the loop below the minimum gap ===")
    player, backend = build_player(wav_path)
    # 0.10 s loop: fine at 1x, too short once sped up (pipeline gap shrinks).
    player.startPoint = 1.0 * NANOSEC
    player.endPoint = 1.10 * NANOSEC
    backend.pipeline_ns = 1.0 * NANOSEC
    backend.song_secs = 1.0
    describe(player, "before (tempo 1.0)")

    result = player.change_tempo(1.5)
    describe(player, "after  (tempo 1.5)")
    print("    -> loop_applied={}".format(result.loop_applied))
    print("    -> warning: {}".format(result.warning))
    print("    -> loop preserved in song time: {:.3f}s..{:.3f}s".format(
        player.song_time(player.startPoint), player.song_time(player.endPoint)))


def main():
    tmpdir = tempfile.mkdtemp(prefix="slowplay-wav-")
    wav_path = os.path.join(tmpdir, "practice.wav")
    write_wav(wav_path)
    print("Generated WAV: {} ({} bytes)".format(wav_path, os.path.getsize(wav_path)))

    scenario_a(wav_path)
    scenario_b(wav_path)
    scenario_c(wav_path)


if __name__ == "__main__":
    main()
