import { describe, it, expect, vi } from "vitest";
import { buildJamMidi, buildJamMidiBytes } from "../lib/exportMidi";
import { encodeWav, encodeWavBytes, type PcmSource } from "../lib/wavEncoder";
import {
  DEFAULT_JAM_PARAMS,
  DEFAULT_MIXER,
  type MixerChannel,
  type MixerState,
} from "../hooks/useJamEngine";
import { renderJamToWav, exportChannelGains } from "../lib/renderJamToWav";
import { snapshotMixer, channelGainDb, isChannelAudible } from "../lib/mixer";

const ALL_CHANNELS: MixerChannel[] = ["drums", "bass", "pads", "lead"];

function mixed(muted: Partial<Record<MixerChannel, boolean>> = {}, volume?: Partial<Record<MixerChannel, number>>): MixerState {
  return {
    volume: { ...DEFAULT_MIXER.volume, ...(volume ?? {}) },
    muted: { ...DEFAULT_MIXER.muted, ...muted },
  };
}

/* ------------------------------------------------------------------ */
/* Minimal SMF parser — enough to assert exactly what a DAW would see. */
/* ------------------------------------------------------------------ */

interface ParsedTrack {
  name: string | null; // InstrumentName / TrackName meta text
  noteOns: { pitch: number; velocity: number; tick: number }[];
  noteOffs: number;
  tempoBpm: number | null;
}

interface ParsedMidi {
  format: number;
  declaredTrackCount: number;
  tracks: ParsedTrack[];
}

function readVarLen(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let value = 0;
  let i = offset;
  for (;;) {
    const b = bytes[i++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return { value, next: i };
}

function parseSmf(buffer: ArrayBuffer): ParsedMidi {
  const bytes = new Uint8Array(buffer);
  const text = (start: number, len: number) => String.fromCharCode(...bytes.slice(start, start + len));
  if (text(0, 4) !== "MThd") throw new Error("not a MIDI file");
  const headerLen = new DataView(buffer).getUint32(4);
  const format = new DataView(buffer).getUint16(8);
  const declaredTrackCount = new DataView(buffer).getUint16(10);

  const tracks: ParsedTrack[] = [];
  let offset = 8 + headerLen;
  while (offset + 8 <= bytes.length && text(offset, 4) === "MTrk") {
    const trackLen = new DataView(buffer).getUint32(offset + 4);
    const start = offset + 8;
    const end = start + trackLen;
    const track: ParsedTrack = { name: null, noteOns: [], noteOffs: 0, tempoBpm: null };
    let i = start;
    let running = 0;
    let tick = 0;
    while (i < end) {
      const delta = readVarLen(bytes, i);
      i = delta.next;
      tick += delta.value;
      let status = bytes[i];
      if (status < 0x80) {
        // running status: this byte is a data byte
        status = running;
      } else {
        i++;
        running = status;
      }
      if (status === 0xff) {
        const type = bytes[i++];
        const len = readVarLen(bytes, i);
        i = len.next;
        if (type === 0x03 || type === 0x04) {
          track.name = text(i, len.value);
        } else if (type === 0x51) {
          const tempo = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
          track.tempoBpm = Math.round(60000000 / tempo);
        }
        i += len.value;
        continue;
      }
      const high = status & 0xf0;
      if (high === 0x90 || high === 0x80) {
        const pitch = bytes[i];
        const velocity = bytes[i + 1];
        i += 2;
        if (high === 0x90 && velocity > 0) track.noteOns.push({ pitch, velocity, tick });
        else track.noteOffs++;
        continue;
      }
      if (high === 0xc0 || high === 0xd0) {
        i += 1;
        continue;
      }
      // other channel messages carry two data bytes
      i += 2;
    }
    tracks.push(track);
    offset = end;
  }
  return { format, declaredTrackCount, tracks };
}

const noteNameToMidi = (name: string): number => {
  const match = /^([A-G])(#|b)?(-?\d+)$/.exec(name);
  if (!match) throw new Error(`bad note ${name}`);
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semitone = base[match[1]];
  if (match[2] === "#") semitone += 1;
  if (match[2] === "b") semitone -= 1;
  return semitone + (Number(match[3]) + 1) * 12;
};

/* ------------------------------------------------------------------ */

describe("MIDI export honors the mixer snapshot", () => {
  it("all-muted snapshot produces a header-only file with zero tracks and zero note events", () => {
    const mixer = mixed({ drums: true, bass: true, pads: true, lead: true });
    const parsed = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, 4, mixer));
    expect(parsed.format).toBe(0);
    expect(parsed.declaredTrackCount).toBe(0);
    expect(parsed.tracks).toHaveLength(0);
    const totalNotes = parsed.tracks.reduce((sum, t) => sum + t.noteOns.length, 0);
    expect(totalNotes).toBe(0);
  });

  it("partial mute: muted channels leave no track at all; unmuted channels keep their notes", () => {
    const mixer = mixed({ lead: true }); // only lead muted
    const parsed = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, 4, mixer));

    const names = parsed.tracks.map((t) => t.name);
    expect(names).toEqual(["CrowdJam Pads", "CrowdJam Bass"]);
    expect(names).not.toContain("CrowdJam Lead");

    // Pads: one 3-note chord per bar; bass: one note per bar.
    const pads = parsed.tracks.find((t) => t.name === "CrowdJam Pads")!;
    const bass = parsed.tracks.find((t) => t.name === "CrowdJam Bass")!;
    expect(pads.noteOns).toHaveLength(4 * 3);
    expect(bass.noteOns).toHaveLength(4);
    // Tempo must survive on the first remaining track.
    expect(pads.tempoBpm).toBe(DEFAULT_JAM_PARAMS.tempo);
  });

  it("muting pads (the track that used to carry tempo) still writes the correct tempo", () => {
    const mixer = mixed({ pads: true });
    const parsed = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, 4, mixer));
    expect(parsed.tracks.map((t) => t.name)).toEqual(["CrowdJam Bass", "CrowdJam Lead"]);
    expect(parsed.tracks[0].tempoBpm).toBe(DEFAULT_JAM_PARAMS.tempo);
  });

  it("an unmuted channel's note content is byte-for-byte unchanged by muting the others", () => {
    const base = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, 4, mixed()));
    const withDrumsMuted = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, 4, mixed({ drums: true })));

    // Drums have no MIDI representation, so muting drums changes nothing.
    expect(withDrumsMuted.tracks).toHaveLength(base.tracks.length);

    const leadWithBassMuted = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, 4, mixed({ bass: true })));
    const leadBase = base.tracks.find((t) => t.name === "CrowdJam Lead")!;
    const leadAfter = leadWithBassMuted.tracks.find((t) => t.name === "CrowdJam Lead")!;
    expect(leadAfter.noteOns.map((n) => [n.pitch, n.velocity, n.tick])).toEqual(
      leadBase.noteOns.map((n) => [n.pitch, n.velocity, n.tick])
    );
  });

  it("muting the lead removes its 8th-note arpeggio from the total note count", () => {
    const bars = 4;
    const unmuted = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, bars, mixed()));
    const mutedLead = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, bars, mixed({ lead: true })));

    const countNotes = (parsed: ParsedMidi) =>
      parsed.tracks.reduce((sum, t) => sum + t.noteOns.length, 0);

    // pads: 3 chord tones/bar, bass: 1 note/bar, lead: 8 arpeggio notes/bar.
    expect(countNotes(unmuted)).toBe(bars * (3 + 1 + 8));
    // With lead muted, only pads + bass remain — no leftover lead notes.
    expect(countNotes(mutedLead)).toBe(bars * (3 + 1));
    expect(noteNameToMidi("C3")).toBe(48); // sanity check the helper
  });

  it("MIDI blob is still a valid file for the muted case", () => {
    const blob = buildJamMidi(DEFAULT_JAM_PARAMS, 4, mixed({ pads: true, bass: true, lead: true }));
    expect(blob.type).toBe("audio/midi");
    expect(blob.size).toBeGreaterThan(0);
  });

  it("falls back to DEFAULT_MIXER when no mixer is supplied (all channels unmuted)", () => {
    const parsed = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, 2));
    expect(parsed.tracks.map((t) => t.name)).toEqual(["CrowdJam Pads", "CrowdJam Bass", "CrowdJam Lead"]);
  });

  it("accepts a partial mixer (only `muted`) and leaves the rest unmuted", () => {
    const parsed = parseSmf(
      buildJamMidiBytes(DEFAULT_JAM_PARAMS, 2, { muted: { lead: true } } as unknown as MixerState)
    );
    // Pads/bass/drums have no mute entry, so default (false) applies.
    expect(parsed.tracks.map((t) => t.name)).toEqual(["CrowdJam Pads", "CrowdJam Bass"]);
  });

  it("accepts a snapshot-shaped options object as the second argument", () => {
    const parsed = parseSmf(buildJamMidiBytes(DEFAULT_JAM_PARAMS, { bars: 2, mixer: mixed({ bass: true }) }));
    expect(parsed.tracks.map((t) => t.name)).toEqual(["CrowdJam Pads", "CrowdJam Lead"]);
    const pads = parsed.tracks.find((t) => t.name === "CrowdJam Pads")!;
    expect(pads.noteOns).toHaveLength(2 * 3);
  });
});

/* ------------------------------------------------------------------ */

describe("WAV export honors the mixer snapshot", () => {
  const makeBuffer = (values: number[], channels = 1): PcmSource => {
    const data = Array.from({ length: channels }, () => new Float32Array(values));
    return {
      numberOfChannels: channels,
      sampleRate: 44100,
      length: values.length,
      getChannelData: (ch: number) => data[ch],
    };
  };

  it("exportChannelGains: muted channels are -Infinity dB, unmuted use the fader value", () => {
    const mixer = mixed({ bass: true });
    const gains = exportChannelGains(mixer);
    expect(gains.bass).toBe(-Infinity);
    expect(gains.pads).toBe(DEFAULT_MIXER.volume.pads);
    expect(gains.drums).toBe(DEFAULT_MIXER.volume.drums);
    expect(gains.lead).toBe(DEFAULT_MIXER.volume.lead);
  });

  it("channelGainDb maps every muted channel to -Infinity and isChannelAudible to false", () => {
    const mixer = mixed({ drums: true, lead: true });
    for (const ch of ALL_CHANNELS) {
      if (ch === "drums" || ch === "lead") {
        expect(isChannelAudible(mixer, ch)).toBe(false);
        expect(channelGainDb(mixer, ch)).toBe(-Infinity);
      } else {
        expect(isChannelAudible(mixer, ch)).toBe(true);
        expect(Number.isFinite(channelGainDb(mixer, ch))).toBe(true);
      }
    }
  });

  it("renderJamToWav hands the renderer a snapshot of the mixer at call time", async () => {
    const mixer = mixed({ pads: true });
    const seen: MixerState[] = [];
    const renderer = vi.fn(async (_p, m: MixerState) => {
      seen.push(snapshotMixer(m));
      // Simulate the user dragging faders / toggling mute mid-export by
      // mutating the *caller's* object after the render has started.
      mixer.muted.bass = true;
      mixer.volume.lead = -40;
      return makeBuffer([0.25, -0.25]);
    });

    await renderJamToWav(DEFAULT_JAM_PARAMS, { mixer, bars: 2, renderer });
    expect(renderer).toHaveBeenCalledTimes(1);
    // The renderer saw the frozen state, not the later mutation.
    expect(seen[0].muted.pads).toBe(true);
    expect(seen[0].muted.bass).toBe(false);
    expect(seen[0].volume.lead).toBe(DEFAULT_MIXER.volume.lead);
  });

  it("all-muted snapshot encodes silence (all samples zero) in the WAV", async () => {
    // Simulate what a silent offline render yields for an all-muted mixer.
    // Read bytes from the encoder core: jsdom's Blob polyfill has no
    // `.arrayBuffer()`, which is exactly why encodeWavBytes returns bytes.
    const silence = makeBuffer(new Array(64).fill(0));
    let capturedMixer: MixerState | null = null;
    let capturedBytes: ArrayBuffer | null = null;
    const currentMixer = mixed({ drums: true, bass: true, pads: true, lead: true });
    await renderJamToWav(DEFAULT_JAM_PARAMS, {
      mixer: currentMixer,
      bars: 1,
      renderer: async () => silence,
      encode: (buffer) => {
        capturedMixer = snapshotMixer(currentMixer);
        capturedBytes = encodeWavBytes(buffer);
        return new Blob([capturedBytes], { type: "audio/wav" });
      },
    });
    expect(capturedMixer!.muted).toEqual({ drums: true, bass: true, pads: true, lead: true });
    const bytes = new Uint8Array(capturedBytes!);
    const view = new DataView(bytes.buffer);
    expect(view.getUint16(22, true)).toBe(1); // mono
    let nonZero = 0;
    for (let i = 44; i < bytes.length; i += 2) {
      if (view.getInt16(i, true) !== 0) nonZero++;
    }
    expect(nonZero).toBe(0);
  });

  it("partial-mute snapshot encodes the renderer's audio through to the WAV samples", async () => {
    let capturedMixer: MixerState | null = null;
    let capturedBytes: ArrayBuffer | null = null;
    await renderJamToWav(DEFAULT_JAM_PARAMS, {
      mixer: mixed({ lead: true }),
      bars: 1,
      renderer: async (_p, m) => {
        capturedMixer = snapshotMixer(m);
        return makeBuffer([0.5, -0.5]);
      },
      encode: (buffer) => {
        capturedBytes = encodeWavBytes(buffer);
        return new Blob([capturedBytes], { type: "audio/wav" });
      },
    });
    expect(capturedMixer!.muted.lead).toBe(true);
    expect(capturedMixer!.muted.pads).toBe(false);
    const view = new DataView(capturedBytes!);
    expect(view.getInt16(44, true)).toBe(Math.floor(0.5 * 0x7fff));
    expect(view.getInt16(46, true)).toBe(Math.floor(-0.5 * 0x8000));
  });

  it("rejects with AbortError if aborted before encoding (unmount mid-export)", async () => {
    const controller = new AbortController();
    const renderer = vi.fn(async () => {
      controller.abort();
      return makeBuffer([0.1]);
    });
    await expect(
      renderJamToWav(DEFAULT_JAM_PARAMS, { mixer: DEFAULT_MIXER, bars: 1, renderer, signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("pre-aborted signal never invokes the renderer", async () => {
    const controller = new AbortController();
    controller.abort();
    const renderer = vi.fn(async () => makeBuffer([0.1]));
    await expect(
      renderJamToWav(DEFAULT_JAM_PARAMS, { mixer: DEFAULT_MIXER, bars: 1, renderer, signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(renderer).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ */

describe("encodeWav / buildJamMidi snapshots stay independent", () => {
  it("snapshotMixer detaches from the source at both levels", () => {
    const source = mixed({ bass: true }, { pads: -30 });
    const snap = snapshotMixer(source);
    source.muted.bass = false;
    source.volume.pads = -3;
    expect(snap.muted.bass).toBe(true);
    expect(snap.volume.pads).toBe(-30);
    expect(snap.volume).not.toBe(source.volume);
    expect(snap.muted).not.toBe(source.muted);
  });

  it("encodeWavBytes emits the exact float samples from the source buffer", () => {
    const channels = [new Float32Array([0.25, -0.75, 0])];
    const bytes = encodeWavBytes({
      numberOfChannels: 1,
      sampleRate: 44100,
      length: 3,
      getChannelData: () => channels[0],
    });
    const view = new DataView(bytes);
    expect(view.getInt16(44, true)).toBe(Math.floor(0.25 * 0x7fff));
    expect(view.getInt16(46, true)).toBe(Math.floor(-0.75 * 0x8000));
    expect(view.getInt16(48, true)).toBe(0);
  });

  it("encodeWav still produces a WAV blob (backwards-compatible surface)", () => {
    const blob = encodeWav({
      numberOfChannels: 1,
      sampleRate: 44100,
      length: 2,
      getChannelData: () => new Float32Array([0.1, 0.2]),
    });
    expect(blob.type).toBe("audio/wav");
  });
});
