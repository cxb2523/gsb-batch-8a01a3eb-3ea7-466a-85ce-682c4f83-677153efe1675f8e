import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// jsdom has no canvas 2d context; the visualizer is irrelevant here.
vi.mock("../components/AudioVisualizer", () => ({
  AudioVisualizer: () => null,
}));

// Capture the snapshot the Studio hands to the export layer, and the MIDI
// bytes it hands to the MIDI builder, without invoking real Tone.js.
type ExportSnapshot = {
  params: unknown;
  mixer: { volume: Record<string, number>; muted: Record<string, boolean> };
  bars?: number;
};
const renderWavMock = vi.fn<(snapshot: ExportSnapshot) => Promise<void>>(async () => {});
const downloadMidiMock = vi.fn<(snapshot: ExportSnapshot, filename: string) => void>();

vi.mock("../hooks/useJamExport", () => ({
  useJamExport: () => ({
    wavPreviewUrl: "blob:preview",
    wavRendering: false,
    wavError: null,
    renderWav: renderWavMock,
    downloadWav: vi.fn(),
    downloadMidi: downloadMidiMock,
  }),
}));

vi.mock("../hooks/usePresence", () => ({
  usePresence: () => ({ totalOnline: 0, inJamRoom: 0, usernames: [], connected: true }),
}));

vi.mock("../lib/socket", () => ({
  getSocket: () => ({ emit: vi.fn(), on: vi.fn(), off: vi.fn(), connected: false }),
}));

const mixerState = {
  volume: { drums: -6, bass: -6, pads: -14, lead: -8 },
  muted: { drums: false, bass: false, pads: false, lead: false },
};

vi.mock("../hooks/useJamEngine", async () => {
  const actual = await vi.importActual<typeof import("../hooks/useJamEngine")>("../hooks/useJamEngine");
  return {
    ...actual,
    useJamEngine: () => ({
      isPlaying: false,
      params: actual.DEFAULT_JAM_PARAMS,
      start: vi.fn(),
      stop: vi.fn(),
      setParams: vi.fn(),
      getAnalyser: () => null,
      mixer: mixerState,
      setChannelVolume: vi.fn(),
      toggleChannelMute: vi.fn(),
    }),
  };
});

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return { ...actual, api: { get: vi.fn(), post: vi.fn() } };
});

import Studio from "../pages/Studio";

beforeEach(() => {
  renderWavMock.mockClear();
  downloadMidiMock.mockClear();
  mixerState.muted = { drums: false, bass: false, pads: false, lead: false };
});

describe("Studio export wiring", () => {
  it("MIDI download passes a deep copy of the current mixer, not the live object", async () => {
    render(<Studio />);
    const midiButton = screen.getByRole("button", { name: /download midi/i });
    await userEvent.click(midiButton);

    expect(downloadMidiMock).toHaveBeenCalledTimes(1);
    const snapshot = downloadMidiMock.mock.calls[0][0];
    expect(snapshot.mixer.muted).toEqual(mixerState.muted);
    // Deep copy — mutating the live mixer must not touch the snapshot.
    mixerState.muted.lead = true;
    expect(snapshot.mixer.muted.lead).toBe(false);
    expect(snapshot.mixer.volume).not.toBe(mixerState.volume);
  });

  it("WAV render passes a snapshot frozen at click time", async () => {
    render(<Studio />);
    const renderButton = screen.getByRole("button", { name: /render .*audio wav/i });
    await userEvent.click(renderButton);

    expect(renderWavMock).toHaveBeenCalledTimes(1);
    const snapshot = renderWavMock.mock.calls[0][0];
    expect(snapshot.mixer.muted).toEqual({ drums: false, bass: false, pads: false, lead: false });
    mixerState.muted.drums = true;
    expect(snapshot.mixer.muted.drums).toBe(false);
  });

  it("reflects a muted channel in the mixer strips' MUTED state", async () => {
    mixerState.muted.pads = true;
    render(<Studio />);
    await waitFor(() => {
      expect(screen.getAllByText("MUTED")).toHaveLength(1);
    });
    expect(screen.getAllByText("MUTE").length).toBe(3);
  });

  it("shows the track count the MIDI export will actually contain", async () => {
    mixerState.muted.pads = true;
    mixerState.muted.bass = true;
    render(<Studio />);
    // Only the lead track survives the snapshot.
    expect(screen.getByRole("button", { name: /download midi \(1 tracks?\)/i })).toBeInTheDocument();
  });
});
