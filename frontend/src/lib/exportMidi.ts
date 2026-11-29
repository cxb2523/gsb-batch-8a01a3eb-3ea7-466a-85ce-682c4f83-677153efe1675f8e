import MidiWriter from "midi-writer-js";
import { SCALES, buildTriad, type JamParams, type MixerState } from "../hooks/useJamEngine";
import {
  isChannelAudible,
  normalizeMixer,
  resolveMixerExportArgs,
  type MixerExportArgument,
} from "./mixer";

const PROGRESSIONS: Record<JamParams["scale"], number[]> = {
  major: [0, 4, 5, 3],
  minor: [0, 5, 2, 6],
  pentatonic: [0, 3, 4, 2],
};

type MidiTrack = InstanceType<typeof MidiWriter.Track>;

/**
 * The channels that actually have a MIDI representation, in the order
 * their tracks appear in the file. Drums are deliberately absent: the
 * MIDI export has always been a note/arrangement export (chords, bass,
 * arpeggio), and the generated kick/hat pattern is not part of it — so
 * muting "drums" leaves this file unchanged rather than producing an
 * empty drum track. Pads/bass/lead, on the other hand, are each written
 * as a real instrument track and therefore must disappear entirely when
 * muted.
 */
const MIDI_CHANNELS = [
  { channel: "pads", name: "CrowdJam Pads" },
  { channel: "bass", name: "CrowdJam Bass" },
  { channel: "lead", name: "CrowdJam Lead" },
] as const;

/**
 * How many instrument tracks the MIDI export would contain for this mixer
 * snapshot — used by the Studio button label so it never promises tracks
 * that a muted channel suppressed.
 */
export function midiTrackCount(mixer: MixerState | Partial<MixerState>): number {
  const normalized = normalizeMixer(mixer);
  return MIDI_CHANNELS.filter(({ channel }) => isChannelAudible(normalized, channel)).length;
}

/**
 * Builds the MIDI bytes for `params`, honoring the mixer state captured in
 * the export snapshot:
 *  - a muted pads/bass/lead channel produces no note events at all, and
 *    no instrument track is emitted for it (not even an empty shell), so
 *    the downloaded file matches what the user heard;
 *  - unmuted channels keep exactly the same note content as before;
 *  - tempo is written on the first surviving track, so a file whose pads
 *    track is muted still imports at the right BPM;
 *  - if every represented channel is muted, the result is a header-only
 *    MIDI file with zero tracks and zero note events.
 *
 * Accepts either the original `(params, bars)` call shape or a mixer
 * snapshot as an extra argument: `(params, bars, mixer)`,
 * `(params, mixer, bars)`, `(params, { bars, mixer })`, etc.
 */
export function buildJamMidiBytes(
  params: JamParams,
  first?: MixerExportArgument,
  second?: MixerExportArgument
): ArrayBuffer {
  const { bars, mixer } = resolveMixerExportArgs(first, second);
  const progression = PROGRESSIONS[params.scale];
  const scaleIntervals = SCALES[params.scale];

  const trackByChannel = new Map<(typeof MIDI_CHANNELS)[number]["channel"], MidiTrack>();
  const orderedTracks: MidiTrack[] = [];
  for (const { channel, name } of MIDI_CHANNELS) {
    if (!isChannelAudible(mixer, channel)) continue;
    const track = new MidiWriter.Track();
    track.addInstrumentName(name);
    trackByChannel.set(channel, track);
    orderedTracks.push(track);
  }

  // Tempo is a meta event; it lives on the first surviving track so the
  // file still plays at the requested BPM when pads are muted.
  if (orderedTracks.length > 0) {
    orderedTracks[0].setTempo(params.tempo);
  }

  const padTrack = trackByChannel.get("pads");
  const bassTrack = trackByChannel.get("bass");
  const leadTrack = trackByChannel.get("lead");

  for (let bar = 0; bar < bars; bar++) {
    const degree = progression[bar % progression.length];
    const chord = buildTriad(scaleIntervals, params.rootNote, degree);

    padTrack?.addEvent(
      new MidiWriter.NoteEvent({ pitch: chord, duration: "1", velocity: 70 })
    );
    bassTrack?.addEvent(
      new MidiWriter.NoteEvent({
        pitch: [chord[0].replace(/\d+$/, (m) => String(Number(m) - 1))],
        duration: "2",
        velocity: 90,
      })
    );
    // Simple deterministic up-down arpeggio across the chord tones, one
    // 8th note per step, eight steps per bar — a real, editable melodic
    // guide rather than an attempt to "capture" the live random lead.
    if (leadTrack) {
      const arpNotes = [chord[0], chord[1], chord[2], chord[1], chord[0], chord[1], chord[2], chord[1]];
      for (const note of arpNotes) {
        leadTrack.addEvent(
          new MidiWriter.NoteEvent({ pitch: [note], duration: "8", velocity: 60 })
        );
      }
    }
  }

  const writer = new MidiWriter.Writer(orderedTracks);
  const bytes = writer.buildFile();
  // Copy into a plain ArrayBuffer — buildFile()'s Uint8Array is typed
  // against the generic ArrayBufferLike (which includes SharedArrayBuffer),
  // and Blob's constructor type requires a concrete ArrayBuffer.
  const arrayBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(arrayBuffer).set(bytes);
  return arrayBuffer;
}

/**
 * Builds a standard General MIDI file (chords + bass + a deterministic
 * arpeggiated melody guide, all on separate tracks) that opens directly in
 * any DAW as editable notes — not audio, actual MIDI note events a
 * producer can rewrite, quantize, or reassign instruments to.
 *
 * The mixer snapshot passed in controls mute: muted channels are omitted
 * entirely (no notes, no empty track), mirroring the WAV export and the
 * live jam.
 *
 * Deliberately deterministic: the live engine's lead/hat parts are
 * randomized per-step for a human, evolving feel, which has no meaningful
 * translation into a fixed MIDI file. Instead of trying to "record" one
 * random performance, this generates a clean, predictable arpeggio over
 * the same chord tones — a more useful starting point for editing than a
 * frozen snapshot of randomness would be.
 */
export function buildJamMidi(
  params: JamParams,
  first?: MixerExportArgument,
  second?: MixerExportArgument
): Blob {
  return new Blob([buildJamMidiBytes(params, first, second)], { type: "audio/midi" });
}
