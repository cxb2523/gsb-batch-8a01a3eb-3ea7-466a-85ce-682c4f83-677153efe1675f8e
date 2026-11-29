import * as Tone from "tone";
import {
  SCALES,
  buildTriad,
  type JamParams,
  type MixerChannel,
  type MixerState,
} from "../hooks/useJamEngine";
import { encodeWav, type PcmSource } from "./wavEncoder";
import {
  channelGainDb,
  resolveMixerExportArgs,
  snapshotMixer,
  type MixerExportArgument,
} from "./mixer";

const PROGRESSIONS: Record<JamParams["scale"], number[]> = {
  major: [0, 4, 5, 3],
  minor: [0, 5, 2, 6],
  pentatonic: [0, 3, 4, 2],
};

export type ChannelGainsDb = Record<MixerChannel, number>;

/**
 * The per-channel Tone.Volume gains the offline graph is built from.
 * Muted channels resolve to -Infinity dB (true silence, no reverb/delay
 * send), unmuted channels to their fader value. Exported and pure so the
 * mute semantics the real render depends on are directly unit-testable
 * without a Web Audio context.
 */
export function exportChannelGains(mixer: MixerState): ChannelGainsDb {
  return {
    drums: channelGainDb(mixer, "drums"),
    bass: channelGainDb(mixer, "bass"),
    pads: channelGainDb(mixer, "pads"),
    lead: channelGainDb(mixer, "lead"),
  };
}

/** Renders a self-contained arrangement and resolves to its PCM buffer. */
export type OfflineRenderer = (params: JamParams, mixer: MixerState, bars: number) => Promise<PcmSource>;

/**
 * Renders the arrangement offline (faster than real-time, deterministic)
 * with Tone.Offline and returns its buffer. Split out from
 * `renderJamToWav` so tests can substitute a synthetic buffer — jsdom has
 * no Web Audio API at all, and the mixer-snapshot + async-safety behavior
 * is what must be verified, not Tone's DSP.
 */
export const renderJamOffline: OfflineRenderer = async (params, mixer, bars) => {
  const secondsPerBar = (60 / params.tempo) * 4;
  const durationSeconds = secondsPerBar * bars;

  // The mixer is read exactly once, up front, into local constants. Even
  // if the caller's mixer object were somehow mutated while this render is
  // in flight, the graph below is already built from these values.
  const gains = exportChannelGains(mixer);

  const buffer = await Tone.Offline(({ transport }) => {
    const compressor = new Tone.Compressor(-18, 3).toDestination();
    const masterFilter = new Tone.Filter(params.filterCutoff, "lowpass").connect(compressor);
    const reverb = new Tone.Freeverb({ roomSize: 0.7, dampening: 3000, wet: params.reverbWet }).connect(masterFilter);
    const delay = new Tone.FeedbackDelay({ delayTime: "8n", feedback: 0.25, wet: 0.18 }).connect(reverb);

    const drumBus = new Tone.Filter(8000, "lowpass");
    const drumChannel = new Tone.Volume(gains.drums).connect(compressor);
    drumBus.connect(drumChannel);
    const kick = new Tone.MembraneSynth({ octaves: 4, pitchDecay: 0.05 }).connect(drumBus);
    const hat = new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.05, sustain: 0 },
    }).connect(drumBus);
    hat.volume.value = -12;

    const bassChannel = new Tone.Volume(gains.bass).connect(reverb);
    const bass = new Tone.MonoSynth({
      oscillator: { type: "triangle" },
      envelope: { attack: 0.02, decay: 0.3, sustain: 0.4, release: 0.4 },
    }).connect(bassChannel);

    const padChannel = new Tone.Volume(gains.pads).connect(reverb);
    const pad = new Tone.PolySynth(Tone.FMSynth, {
      envelope: { attack: 0.6, decay: 0.3, sustain: 0.6, release: 1.5 },
    }).connect(padChannel);

    const leadChannel = new Tone.Volume(gains.lead).connect(delay);
    const lead = new Tone.PolySynth(Tone.Synth, {
      envelope: { attack: 0.01, decay: 0.2, sustain: 0.15, release: 0.4 },
    }).connect(leadChannel);

    // Drive the *offline* context's Transport (provided to the callback),
    // not the deprecated module-level `Tone.Transport`. Tone.Offline swaps
    // the global context, but `Tone.Transport` is a binding captured at
    // import time and stays pinned to the original live-context transport;
    // scheduling on it leaves the offline transport — which is the one
    // actually rendered — never started, producing a silent WAV.
    transport.bpm.value = params.tempo;
    const progression = PROGRESSIONS[params.scale];
    const scaleIntervals = SCALES[params.scale];
    let barIndex = 0;
    let currentChord: string[] = [];

    new Tone.Loop((time) => {
      const degree = progression[barIndex % progression.length];
      currentChord = buildTriad(scaleIntervals, params.rootNote, degree);
      pad.triggerAttackRelease(currentChord, "1m", time);
      bass.triggerAttackRelease(currentChord[0], "2n", time);
      barIndex += 1;
    }, "1m").start(0);

    new Tone.Sequence(
      (time, step: number) => {
        if (step === 0 || step === 8) kick.triggerAttackRelease("C1", "8n", time);
        if (Math.random() < 0.25 + params.energy * 0.5) hat.triggerAttackRelease("16n", time);
      },
      Array.from({ length: 16 }, (_, i) => i),
      "16n"
    ).start(0);

    new Tone.Sequence(
      (time) => {
        if (Math.random() > 0.35 + params.energy * 0.35) return;
        if (currentChord.length === 0) return;
        const note = currentChord[Math.floor(Math.random() * currentChord.length)];
        const octaveUp = Tone.Frequency(note).transpose(12).toNote();
        lead.triggerAttackRelease(Math.random() < 0.5 ? note : octaveUp, "8n", time);
      },
      ["8n"],
      "8n"
    ).start(0);

    transport.start();
  }, durationSeconds);

  return buffer.get() as unknown as PcmSource;
};

export interface RenderJamOptions {
  /** Mixer snapshot taken when the export was initiated. */
  mixer?: Partial<MixerState> | null;
  bars?: number;
  /** Alternative offline renderer (tests inject a synthetic one). */
  renderer?: OfflineRenderer;
  /** Alternative WAV encoder (tests inspect the encoded bytes). */
  encode?: (buffer: PcmSource) => Blob;
  /**
   * Optional cancellation signal. When aborted mid-render, the promise
   * rejects with an AbortError instead of resolving to a Blob the caller
   * has already navigated away from. Tone.Offline itself isn't
   * interruptible, so the abort is observed right after it settles.
   */
  signal?: AbortSignal;
}

/**
 * Renders the arrangement offline and returns a downloadable WAV blob —
 * this is the "real audio file a producer can drag into any DAW" export.
 *
 * Signature accepts `(params, mixer?, bars?)` — the mixer snapshot taken
 * at export time — or a `{ mixer, bars, renderer, signal }` options
 * object. Muted channels are rendered at -Infinity dB, so they contribute
 * no samples (including no reverb/delay send) to the returned audio.
 */
export async function renderJamToWav(
  params: JamParams,
  first?: MixerExportArgument | RenderJamOptions,
  second?: MixerExportArgument
): Promise<Blob> {
  // The options object is recognized only by its unique keys (`renderer`/
  // `signal`/`encode`), so a plain `{ bars, mixer }` argument is still
  // handled by the positional normalizer below.
  const options = isRenderJamOptions(first) ? first : undefined;
  // When options carry the mixer, build the snapshot directly: `mixer` there
  // is `Partial<MixerState>`, which the positional heuristic would mistake
  // for another options bag.
  const resolved = options
    ? {
        bars: typeof options.bars === "number" ? options.bars : 8,
        mixer: snapshotMixer(options.mixer),
      }
    : resolveMixerExportArgs(first as MixerExportArgument | undefined, second);
  const { bars, mixer } = resolved;
  const renderer = options?.renderer ?? renderJamOffline;
  const encode = options?.encode ?? encodeWav;
  const signal = options?.signal;

  throwIfAborted(signal);
  const buffer = await renderer(params, mixer, bars);
  throwIfAborted(signal);
  return encode(buffer);
}

function isRenderJamOptions(value: unknown): value is RenderJamOptions {
  return (
    typeof value === "object" &&
    value !== null &&
    ("renderer" in value || "signal" in value || "encode" in value)
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const error = new Error("Export was cancelled");
    error.name = "AbortError";
    throw error;
  }
}
