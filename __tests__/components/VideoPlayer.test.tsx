import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SubtitleTrack } from "@/lib/subtitles";

/* ------------------------------------------------------------------ */
/* Hoisted fakes shared with the vi.mock factories below.              */
/* ------------------------------------------------------------------ */

const vidstackMocks = vi.hoisted(() => {
  /** Every mounted fake MediaPlayer instance, newest last. */
  const instances: Array<Record<string, unknown>> = [];
  return { instances };
});

const storeMock = vi.hoisted(() => ({
  videoProgress: {} as Record<string, number>,
  setVideoProgress: (fileId: string, time: number) => {
    storeMock.videoProgress = {
      ...storeMock.videoProgress,
      [fileId]: time,
    };
  },
}));

const urlMock = vi.hoisted(() => ({
  created: [] as string[],
  revoked: [] as string[],
}));

vi.mock("framer-motion", () => {
  const motionProps = new Set([
    "whileHover",
    "whileTap",
    "initial",
    "animate",
    "exit",
    "variants",
    "transition",
    "layout",
  ]);
  const filterProps = (props: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(props).filter(([key]) => !motionProps.has(key)),
    );
  return {
    motion: {
      div: React.forwardRef(function MotionDiv(
        {
          children,
          ...props
        }: React.PropsWithChildren<Record<string, unknown>>,
        ref: React.Ref<HTMLDivElement>,
      ) {
        return React.createElement(
          "div",
          { ref, ...filterProps(props) },
          children,
        );
      }),
    },
    AnimatePresence: ({ children }: React.PropsWithChildren) => children,
  };
});

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/hooks/useUser", () => ({ useUser: () => null }));

vi.mock("@/lib/store", () => ({
  useAppStore: Object.assign(
    () => ({
      videoProgress: storeMock.videoProgress,
      setVideoProgress: storeMock.setVideoProgress,
      addToast: vi.fn(),
      isTheaterMode: false,
      toggleTheaterMode: vi.fn(),
      sharePolicy: undefined,
    }),
    {
      getState: () => ({
        isAudioPlaying: false,
        toggleAudioPlay: vi.fn(),
      }),
    },
  ),
}));

vi.mock("@/components/file-details/video-player/Controls", () => ({
  VideoControlsOverlay: () => null,
}));

vi.mock("@vidstack/react", async () => {
  const React = await import("react");

  const FakeMediaPlayer = React.forwardRef(function FakeMediaPlayer(
    props: Record<string, any>,
    ref: React.Ref<unknown>,
  ) {
    const instanceRef = React.useRef<Record<string, unknown> | null>(null);
    if (!instanceRef.current) {
      instanceRef.current = {
        currentTime: 0,
        play: vi.fn().mockResolvedValue(undefined),
        pause: vi.fn(),
        el: document.createElement("div"),
      };
    }

    React.useImperativeHandle(ref, () => instanceRef.current);
    React.useEffect(() => {
      vidstackMocks.instances.push(
        instanceRef.current as Record<string, unknown>,
      );
      return () => {
        const idx = vidstackMocks.instances.indexOf(
          instanceRef.current as Record<string, unknown>,
        );
        if (idx >= 0) vidstackMocks.instances.splice(idx, 1);
      };
    }, []);

    const src =
      typeof props.src === "string" ? props.src : (props.src?.src ?? "");

    return React.createElement(
      "div",
      { "data-testid": "media-player", "data-src": src },
      props.children,
      React.createElement(
        "div",
        { "data-testid": "player-controls" },
        React.createElement("button", {
          "data-testid": "emit-canplay",
          onClick: () => props.onCanPlay?.(),
        }),
        React.createElement("button", {
          "data-testid": "emit-timeupdate",
          onClick: () =>
            props.onTimeUpdate?.({
              currentTime: instanceRef.current?.currentTime,
            }),
        }),
        React.createElement("button", {
          "data-testid": "emit-ended",
          onClick: () => props.onEnded?.(),
        }),
      ),
    );
  });

  return {
    MediaPlayer: FakeMediaPlayer,
    MediaProvider: ({ children }: React.PropsWithChildren) =>
      React.createElement("div", null, children),
    Track: (props: Record<string, unknown>) =>
      React.createElement("track", props),
    useMediaState: () => false,
  };
});

vi.mock("@vidstack/react/player/layouts/default", () => ({
  DefaultVideoLayout: () => null,
  DefaultAudioLayout: () => null,
  defaultLayoutIcons: {},
}));

import VideoPlayer from "@/components/file-details/VideoPlayer";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const SRC_A = "/api/download?fileId=file-a";
const SRC_B = "/api/download?fileId=file-b";
const SRT_A_URL = "/subs/a.srt";
const SRT_B_URL = "/subs/b.srt";
const VTT_URL = "/subs/ready.vtt";
const SRT_A = "1\n00:00:01,000 --> 00:00:02,000\nHello A\n";
const SRT_B = "1\n00:00:01,000 --> 00:00:02,000\nHello B\n";

function makeTrack(src: string): SubtitleTrack {
  return {
    kind: "subtitles",
    src,
    srcLang: "en",
    label: src,
    default: false,
  };
}

interface DeferredFetch {
  promise: Promise<Response>;
  resolve: (body: string) => void;
  reject: (error: unknown) => void;
}

function deferredFetch(): DeferredFetch {
  let resolve!: (response: Response) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Response>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {
    promise,
    resolve: (body: string) =>
      resolve({ text: () => Promise.resolve(body) } as Response),
    reject,
  };
}

function mountedTrackSrcs(): string[] {
  return Array.from(document.querySelectorAll("track")).map((track) =>
    track.getAttribute("src"),
  ) as string[];
}

function latestPlayer(): Record<string, any> {
  return vidstackMocks.instances[vidstackMocks.instances.length - 1] as Record<
    string,
    any
  >;
}

function emitCanPlay() {
  const buttons = screen.getAllByTestId("emit-canplay");
  fireEvent.click(buttons[buttons.length - 1]);
}

function emitTimeUpdate() {
  const buttons = screen.getAllByTestId("emit-timeupdate");
  fireEvent.click(buttons[buttons.length - 1]);
}

function renderPlayer(props: Record<string, unknown> = {}) {
  return render(
    <VideoPlayer
      src={SRC_A}
      title="movie.mp4"
      type="video"
      subtitleTracks={[]}
      {...props}
    />,
  );
}

let fetchMock: ReturnType<typeof vi.fn>;
let blobSequence = 0;
const originalCreateObjectURL = URL.createObjectURL.bind(URL);
const originalRevokeObjectURL = URL.revokeObjectURL.bind(URL);

beforeEach(() => {
  storeMock.videoProgress = {};
  urlMock.created = [];
  urlMock.revoked = [];
  vidstackMocks.instances.length = 0;
  blobSequence = 0;

  URL.createObjectURL = vi.fn(() => {
    const url = `blob:mock-${++blobSequence}`;
    urlMock.created.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    urlMock.revoked.push(url);
  });

  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
});

/* ------------------------------------------------------------------ */
/* Subtitle handling                                                   */
/* ------------------------------------------------------------------ */

describe("VideoPlayer subtitle handling", () => {
  it("converts an SRT track to a VTT blob and mounts only that blob", async () => {
    fetchMock.mockResolvedValue({
      text: () => Promise.resolve(SRT_A),
    } as Response);

    renderPlayer({ subtitleTracks: [makeTrack(SRT_A_URL)] });

    expect(fetchMock).toHaveBeenCalledWith(SRT_A_URL);

    // Wait until the processed blob track is mounted.
    await vi.waitFor(() => {
      const srcs = mountedTrackSrcs();
      expect(srcs).toHaveLength(1);
      expect(srcs[0]).toMatch(/^blob:/);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(urlMock.created).toEqual([mountedTrackSrcs()[0]]);
  });

  it("mounts a .vtt track as-is without fetching or creating a blob", async () => {
    renderPlayer({ subtitleTracks: [makeTrack(VTT_URL)] });

    await vi.waitFor(() => expect(mountedTrackSrcs()).toEqual([VTT_URL]));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(urlMock.created).toEqual([]);
  });

  it("does not re-convert the same subtitle when it is selected again", async () => {
    fetchMock.mockResolvedValue({
      text: () => Promise.resolve(SRT_A),
    } as Response);

    const { rerender } = renderPlayer({
      subtitleTracks: [makeTrack(SRT_A_URL)],
    });

    await vi.waitFor(() => expect(mountedTrackSrcs()[0]).toMatch(/^blob:/));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstBlob = urlMock.created[0];

    // Parent passes a brand-new array (re-selection) with the same track src.
    rerender(
      <VideoPlayer
        src={SRC_A}
        title="movie.mp4"
        type="video"
        subtitleTracks={[makeTrack(SRT_A_URL)]}
      />,
    );

    await vi.waitFor(() => expect(mountedTrackSrcs()).toEqual([firstBlob]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(urlMock.created).toEqual([firstBlob]);
    expect(urlMock.revoked).toEqual([]);
  });

  it("discards a slow stale conversion after switching src and revokes its blob", async () => {
    vi.useFakeTimers();
    const slowA = deferredFetch();
    const slowB = deferredFetch();
    fetchMock.mockImplementation((input: string) =>
      input === SRT_A_URL ? slowA.promise : slowB.promise,
    );

    const { rerender } = renderPlayer({
      src: SRC_A,
      subtitleTracks: [makeTrack(SRT_A_URL)],
    });
    expect(fetchMock).toHaveBeenCalledWith(SRT_A_URL);

    // Switch videos while the first subtitle request is still in flight.
    rerender(
      <VideoPlayer
        src={SRC_B}
        title="movie-b.mp4"
        type="video"
        subtitleTracks={[makeTrack(SRT_B_URL)]}
      />,
    );
    expect(fetchMock).toHaveBeenCalledWith(SRT_B_URL);
    expect(mountedTrackSrcs()).toEqual([]);

    // The old request resolves last: its conversion result must be dropped...
    await act(async () => {
      slowA.resolve(SRT_A);
    });
    expect(mountedTrackSrcs()).toEqual([]);
    // ...and the blob it created must be released immediately.
    expect(urlMock.revoked).toEqual(urlMock.created);

    // The new video only ever mounts its own subtitle blob.
    await act(async () => {
      slowB.resolve(SRT_B);
    });
    const mounted = mountedTrackSrcs();
    expect(mounted).toHaveLength(1);
    expect(mounted[0]).toMatch(/^blob:/);
    expect(urlMock.revoked).not.toContain(mounted[0]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("revokes the previous video's blob URL when switching videos", async () => {
    fetchMock
      .mockResolvedValueOnce({
        text: () => Promise.resolve(SRT_A),
      } as Response)
      .mockResolvedValueOnce({
        text: () => Promise.resolve(SRT_B),
      } as Response);

    const { rerender } = renderPlayer({
      src: SRC_A,
      subtitleTracks: [makeTrack(SRT_A_URL)],
    });

    await vi.waitFor(() => expect(mountedTrackSrcs()[0]).toMatch(/^blob:/));
    const blobA = urlMock.created[0];

    rerender(
      <VideoPlayer
        src={SRC_B}
        title="movie-b.mp4"
        type="video"
        subtitleTracks={[makeTrack(SRT_B_URL)]}
      />,
    );

    await vi.waitFor(() => {
      const srcs = mountedTrackSrcs();
      expect(srcs).toHaveLength(1);
      expect(srcs[0]).not.toBe(blobA);
    });
    expect(urlMock.revoked).toContain(blobA);
    expect(mountedTrackSrcs()[0]).toBe(urlMock.created[1]);
  });

  it("reuses a cached subtitle conversion when switching back to its video", async () => {
    fetchMock
      .mockResolvedValueOnce({
        text: () => Promise.resolve(SRT_A),
      } as Response)
      .mockResolvedValueOnce({
        text: () => Promise.resolve(SRT_B),
      } as Response);

    const { rerender } = renderPlayer({
      src: SRC_A,
      subtitleTracks: [makeTrack(SRT_A_URL)],
    });
    await vi.waitFor(() => expect(mountedTrackSrcs()[0]).toMatch(/^blob:/));
    const blobA = urlMock.created[0];

    rerender(
      <VideoPlayer
        src={SRC_B}
        title="movie-b.mp4"
        type="video"
        subtitleTracks={[makeTrack(SRT_B_URL)]}
      />,
    );
    await vi.waitFor(() =>
      expect(mountedTrackSrcs()[0]).toBe(urlMock.created[1]),
    );

    // Back to A: its conversion is served from the cache, no third fetch.
    rerender(
      <VideoPlayer
        src={SRC_A}
        title="movie.mp4"
        type="video"
        subtitleTracks={[makeTrack(SRT_A_URL)]}
      />,
    );
    await vi.waitFor(() => expect(mountedTrackSrcs()).toEqual([blobA]));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(urlMock.created).toHaveLength(2);
  });

  it("revokes every cached blob URL on unmount", async () => {
    fetchMock
      .mockResolvedValueOnce({
        text: () => Promise.resolve(SRT_A),
      } as Response)
      .mockResolvedValueOnce({
        text: () => Promise.resolve(SRT_B),
      } as Response);

    const { rerender, unmount } = renderPlayer({
      src: SRC_A,
      subtitleTracks: [makeTrack(SRT_A_URL)],
    });
    await vi.waitFor(() => expect(mountedTrackSrcs()[0]).toMatch(/^blob:/));

    rerender(
      <VideoPlayer
        src={SRC_B}
        title="movie-b.mp4"
        type="video"
        subtitleTracks={[makeTrack(SRT_B_URL)]}
      />,
    );
    await vi.waitFor(() => expect(mountedTrackSrcs()[0]).toMatch(/^blob:/));

    const stillAlive = mountedTrackSrcs();
    unmount();
    expect(stillAlive.every((url) => urlMock.revoked.includes(url))).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Resume prompt                                                       */
/* ------------------------------------------------------------------ */

describe("VideoPlayer resume prompt", () => {
  it("prompts only when the current file's saved progress exceeds the threshold", () => {
    // Exactly at the threshold (10s) does not prompt.
    storeMock.videoProgress = { "file-a": 10 };
    const atThreshold = renderPlayer();
    emitCanPlay();
    expect(screen.queryByText("resumeTitle")).toBeNull();
    atThreshold.unmount();

    // Above the threshold: the prompt shows for the current file.
    storeMock.videoProgress = { "file-a": 11 };
    const aboveThreshold = renderPlayer();
    emitCanPlay();
    expect(screen.getByText("resumeTitle")).toBeTruthy();
    aboveThreshold.unmount();

    // A different file with sub-threshold progress never prompts.
    storeMock.videoProgress = { "file-a": 42, "file-b": 5 };
    render(<VideoPlayer src={SRC_B} title="movie-b.mp4" type="video" />);
    expect(screen.queryByText("resumeTitle")).toBeNull();
    emitCanPlay();
    expect(screen.queryByText("resumeTitle")).toBeNull();
  });

  it("clears the previous file's prompt and resume time when switching src", () => {
    storeMock.videoProgress = { "file-a": 42, "file-b": 30 };
    const { rerender } = renderPlayer();
    emitCanPlay();
    expect(screen.getByText("resumeTitle")).toBeTruthy();

    rerender(<VideoPlayer src={SRC_B} title="movie-b.mp4" type="video" />);

    // The old prompt disappears immediately, even before the new can-play.
    expect(screen.queryByText("resumeTitle")).toBeNull();

    // The new file's prompt carries its own progress, never file-a's 42s.
    emitCanPlay();
    expect(screen.getByText("resumeTitle")).toBeTruthy();
    fireEvent.click(screen.getByText("resumeButton"));
    expect(latestPlayer().currentTime).toBe(30);
  });

  it("start over writes zero to the prompted file and closes the prompt", () => {
    storeMock.videoProgress = { "file-a": 42 };
    renderPlayer();
    emitCanPlay();

    fireEvent.click(screen.getByText("startOver"));

    expect(screen.queryByText("resumeTitle")).toBeNull();
    expect(storeMock.videoProgress["file-a"]).toBe(0);
    expect(latestPlayer().currentTime).toBe(0);
  });

  it("resume seeks the prompted file and starts playback after the timer", async () => {
    vi.useFakeTimers();
    storeMock.videoProgress = { "file-a": 42 };
    renderPlayer();
    emitCanPlay();

    const player = latestPlayer();
    fireEvent.click(screen.getByText("resumeButton"));

    expect(screen.queryByText("resumeTitle")).toBeNull();
    expect(player.currentTime).toBe(42);
    expect(player.play).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(player.play).toHaveBeenCalledTimes(1);
    // Resuming must not alter the saved progress of the file.
    expect(storeMock.videoProgress["file-a"]).toBe(42);
  });

  it("never writes progress for the previous file after switching videos", () => {
    storeMock.videoProgress = { "file-a": 42 };
    const { rerender } = renderPlayer();
    emitCanPlay();
    fireEvent.click(screen.getByText("startOver"));
    expect(storeMock.videoProgress["file-a"]).toBe(0);

    rerender(<VideoPlayer src={SRC_B} title="movie-b.mp4" type="video" />);

    // Time updates from the new player are attributed to the new file only.
    const playerB = latestPlayer();
    playerB.currentTime = 10;
    emitTimeUpdate();

    expect(storeMock.videoProgress["file-b"]).toBe(10);
    expect(storeMock.videoProgress["file-a"]).toBe(0);
  });

  it("makes the resume decision once per src so a later can-play cannot re-prompt", () => {
    storeMock.videoProgress = {};
    const { rerender } = renderPlayer();

    // First can-play with no saved progress: no prompt, decision recorded.
    emitCanPlay();
    expect(screen.queryByText("resumeTitle")).toBeNull();

    // Progress arrives during playback and the component re-renders; a later
    // can-play (e.g. after a stall) must not pop the prompt over the video
    // that is already playing.
    storeMock.videoProgress = { "file-a": 99 };
    rerender(<VideoPlayer src={SRC_A} title="movie.mp4" type="video" />);
    emitCanPlay();
    expect(screen.queryByText("resumeTitle")).toBeNull();
  });
});
