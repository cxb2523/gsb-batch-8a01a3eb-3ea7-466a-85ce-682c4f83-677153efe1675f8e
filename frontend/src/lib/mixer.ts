import {
  DEFAULT_MIXER,
  type MixerChannel,
  type MixerState,
} from "../hooks/useJamEngine";

/**
 * Mixer helpers shared by the live engine-facing code and both export
 * paths (WAV + MIDI).
 *
 * Exports must be driven by a *snapshot* of the mixer taken when the user
 * starts the export, not by whichever fader/mute state happens to be live
 * when an async render finally resolves. `snapshotMixer` returns a fully
 * detached copy (new objects at both levels), so mutating the live mixer —
 * or the mixer object originally passed in — can no longer change an
 * export that is already in flight.
 */
export function normalizeMixer(mixer?: Partial<MixerState> | null): MixerState {
  return {
    volume: { ...DEFAULT_MIXER.volume, ...(mixer?.volume ?? {}) },
    muted: { ...DEFAULT_MIXER.muted, ...(mixer?.muted ?? {}) },
  };
}

/** Returns a deep-enough copy: every channel value is a primitive, so
 * copying both records fully detaches the snapshot from the source. */
export function snapshotMixer(mixer?: Partial<MixerState> | null): MixerState {
  const normalized = normalizeMixer(mixer);
  return {
    volume: { ...normalized.volume },
    muted: { ...normalized.muted },
  };
}

/**
 * Argument accepted by the export entry points for their optional second/
 * third parameter. Exports historically took `(params, bars)`, so the
 * mixer-aware versions accept a snapshot and/or bar count in either order,
 * plus an options object. This keeps existing call sites working while
 * giving the Studio a shape that makes the snapshot explicit.
 */
export type MixerExportArgument =
  | number
  | MixerState
  | Partial<MixerState>
  | { bars?: number; mixer?: Partial<MixerState> | null }
  | null
  | undefined;

export interface ResolvedExportArgs {
  bars: number;
  mixer: MixerState;
}

function looksLikeMixer(value: object): boolean {
  return "volume" in value || "muted" in value;
}

/**
 * Normalizes the flexible export-argument shapes into a concrete bar count
 * and a snapshot. The returned mixer is always a fresh snapshot, so callers
 * can hand it to an async render without the caller's live state leaking
 * in later.
 */
export function resolveMixerExportArgs(
  first?: MixerExportArgument,
  second?: MixerExportArgument,
  defaultBars = 8
): ResolvedExportArgs {
  let bars = defaultBars;
  let mixer: Partial<MixerState> | null | undefined;

  for (const arg of [first, second]) {
    if (arg === null || arg === undefined) continue;
    if (typeof arg === "number") {
      bars = arg;
    } else if (looksLikeMixer(arg as object)) {
      mixer = arg as Partial<MixerState>;
    } else {
      const options = arg as { bars?: number; mixer?: Partial<MixerState> | null };
      if (typeof options.bars === "number") bars = options.bars;
      if (options.mixer !== undefined) mixer = options.mixer;
    }
  }

  return { bars, mixer: snapshotMixer(mixer) };
}

/** True when a channel is allowed to produce sound/notes: unmuted. Volume
 * is not a gate here — a quiet-but-unmuted channel still exists. */
export function isChannelAudible(mixer: MixerState, channel: MixerChannel): boolean {
  return !mixer.muted[channel];
}

/**
 * Gain in dB for the channel's Tone.Volume node. A muted channel is
 * represented by -Infinity dB (gain 0) rather than merely being skipped,
 * which is what guarantees muted channels contribute no samples to the
 * rendered WAV — including no reverb/delay send.
 */
export function channelGainDb(mixer: MixerState, channel: MixerChannel): number {
  return mixer.muted[channel] ? -Infinity : mixer.volume[channel];
}
