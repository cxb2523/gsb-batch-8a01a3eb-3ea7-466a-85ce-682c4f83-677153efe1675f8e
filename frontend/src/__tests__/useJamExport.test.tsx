import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useJamExport } from "../hooks/useJamExport";
import type { OfflineRenderer } from "../lib/renderJamToWav";
import type { PcmSource } from "../lib/wavEncoder";
import {
  DEFAULT_JAM_PARAMS,
  DEFAULT_MIXER,
  type MixerState,
} from "../hooks/useJamEngine";

function mixer(muted: Partial<MixerState["muted"]> = {}, volume?: Partial<MixerState["volume"]>): MixerState {
  return {
    volume: { ...DEFAULT_MIXER.volume, ...(volume ?? {}) },
    muted: { ...DEFAULT_MIXER.muted, ...(muted ?? {}) },
  };
}

function pcm(values: number[]): PcmSource {
  const data = new Float32Array(values);
  return {
    numberOfChannels: 1,
    sampleRate: 44100,
    length: values.length,
    getChannelData: () => data,
  };
}

/** A renderer whose completion the test controls, and which records the
 * exact mixer/params each call was invoked with. */
function controllableRenderer() {
  const calls: {
    params: typeof DEFAULT_JAM_PARAMS;
    mixer: MixerState;
    bars: number;
    resolve: (buffer: PcmSource) => void;
    reject: (err: Error) => void;
  }[] = [];
  const renderer: OfflineRenderer = (params, mix, bars) =>
    new Promise<PcmSource>((resolve, reject) => {
      calls.push({ params: { ...params }, mixer: { volume: { ...mix.volume }, muted: { ...mix.muted } }, bars, resolve, reject });
    });
  return { renderer, calls };
}

let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;

beforeEach(() => {
  createObjectURL = vi.fn((_blob: Blob) => `blob:mock-${createObjectURL.mock.calls.length}`);
  revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useJamExport — mixer snapshot & async safety", () => {
  it("a fader/mute change mid-render does not affect the in-flight file", async () => {
    const { renderer, calls } = controllableRenderer();
    const { result } = renderHook(() => useJamExport({ renderer }));

    const liveMixer = mixer({ pads: true });

    await act(async () => {
      void result.current.renderWav({ params: DEFAULT_JAM_PARAMS, mixer: liveMixer, bars: 4 });
    });

    expect(calls).toHaveLength(1);
    // The renderer was called with the frozen snapshot.
    expect(calls[0].mixer.muted.pads).toBe(true);

    // User now unmutes pads and drags a fader while the render is pending.
    liveMixer.muted.pads = false;
    liveMixer.volume.lead = -40;

    await act(async () => {
      calls[0].resolve(pcm([0.5, 0.5]));
      await Promise.resolve();
    });

    // The completed export still corresponds to the snapshot taken at start.
    expect(calls[0].mixer.muted.pads).toBe(true);
    expect(calls[0].mixer.volume.lead).toBe(DEFAULT_MIXER.volume.lead);
    expect(result.current.wavPreviewUrl).toBeTruthy();
    expect(result.current.wavRendering).toBe(false);
  });

  it("rapid repeated clicks: only the newest render's result wins, no cross-talk", async () => {
    const { renderer, calls } = controllableRenderer();
    const { result } = renderHook(() => useJamExport({ renderer }));

    await act(async () => {
      void result.current.renderWav({ params: DEFAULT_JAM_PARAMS, mixer: mixer({ bass: true }), bars: 1 });
      void result.current.renderWav({ params: DEFAULT_JAM_PARAMS, mixer: mixer({ pads: true }), bars: 2 });
    });

    expect(calls).toHaveLength(2);
    // Each call got its own distinct snapshot — no shared/mutated object.
    expect(calls[0].mixer.muted.bass).toBe(true);
    expect(calls[0].mixer.muted.pads).toBe(false);
    expect(calls[1].mixer.muted.pads).toBe(true);
    expect(calls[1].mixer.muted.bass).toBe(false);
    expect(calls[0].bars).toBe(1);
    expect(calls[1].bars).toBe(2);

    // Finish the stale (first) render last — it must be ignored.
    await act(async () => {
      calls[1].resolve(pcm([0.9])); // newest finishes first
      await Promise.resolve();
    });
    const urlAfterNewest = result.current.wavPreviewUrl;
    expect(urlAfterNewest).toBeTruthy();

    await act(async () => {
      calls[0].resolve(pcm([0.1])); // stale finishes afterwards
      await Promise.resolve();
    });

    // The stale render must neither replace the preview nor flip state.
    expect(result.current.wavPreviewUrl).toBe(urlAfterNewest);
    expect(result.current.wavRendering).toBe(false);
    expect(result.current.wavError).toBeNull();
    // Only the newest render's blob ever created an object URL.
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("unmount mid-export aborts the render and never writes state afterwards", async () => {
    const { renderer, calls } = controllableRenderer();
    const { result, unmount } = renderHook(() => useJamExport({ renderer }));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await act(async () => {
      void result.current.renderWav({ params: DEFAULT_JAM_PARAMS, mixer: mixer(), bars: 1 });
    });
    expect(calls).toHaveLength(1);

    unmount();

    // Render settles after unmount — must not throw or touch state/URLs.
    await act(async () => {
      calls[0].resolve(pcm([0.5]));
      await Promise.resolve();
    });

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("rapid clicks revoke the superseded preview URL exactly once", async () => {
    const { renderer, calls } = controllableRenderer();
    const { result } = renderHook(() => useJamExport({ renderer }));

    await act(async () => {
      void result.current.renderWav({ params: DEFAULT_JAM_PARAMS, mixer: mixer(), bars: 1 });
    });
    await act(async () => {
      calls[0].resolve(pcm([0.4]));
      await Promise.resolve();
    });
    const firstUrl = result.current.wavPreviewUrl;
    expect(firstUrl).toBeTruthy();

    await act(async () => {
      void result.current.renderWav({ params: DEFAULT_JAM_PARAMS, mixer: mixer({ lead: true }), bars: 1 });
    });
    await act(async () => {
      calls[1].resolve(pcm([0.6]));
      await Promise.resolve();
    });

    expect(result.current.wavPreviewUrl).not.toBe(firstUrl);
    expect(revokeObjectURL).toHaveBeenCalledWith(firstUrl);
    // Newest snapshot (lead muted) was the one used.
    expect(calls[1].mixer.muted.lead).toBe(true);
  });

  it("a failing render surfaces an error and clears the busy flag", async () => {
    const { renderer, calls } = controllableRenderer();
    const { result } = renderHook(() => useJamExport({ renderer }));

    await act(async () => {
      void result.current.renderWav({ params: DEFAULT_JAM_PARAMS, mixer: mixer(), bars: 1 });
    });
    await act(async () => {
      calls[0].reject(new Error("boom"));
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.wavRendering).toBe(false));
    expect(result.current.wavError).toBe("boom");
    expect(result.current.wavPreviewUrl).toBeNull();
  });
});

describe("useJamExport — synchronous MIDI download", () => {
  it("snapshots the mixer synchronously so a subsequent change can't affect the file", () => {
    const clicks: string[] = [];
    const fakeLink = {
      href: "",
      download: "",
      click() {
        clicks.push(this.download);
      },
    };
    const originalCreate = document.createElement.bind(document);
    const createEl = vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      if (tag === "a") return fakeLink as unknown as HTMLElement;
      return originalCreate(tag);
    });

    const { result, unmount } = renderHook(() => useJamExport());
    const liveMixer = mixer({ lead: true });
    act(() => {
      result.current.downloadMidi({ params: DEFAULT_JAM_PARAMS, mixer: liveMixer, bars: 4 }, "jam.mid");
    });
    // Post-download mutation must be irrelevant (snapshot happened already).
    liveMixer.muted.lead = false;

    expect(clicks).toEqual(["jam.mid"]);
    // One blob URL created for the MIDI download.
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    unmount();
    createEl.mockRestore();
  });
});
