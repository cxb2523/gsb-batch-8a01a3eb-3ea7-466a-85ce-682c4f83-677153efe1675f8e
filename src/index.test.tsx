import React from "react";
import { act, render } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NowPlayingContextProvider, useNowPlaying, PlaybackInterruptedError } from "./index";

type NowPlaying = ReturnType<typeof useNowPlaying>;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface MockPlayer {
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  currentTime: number;
}

let mockPlayer: MockPlayer;
let playCalls: Deferred<void>[];

/**
 * Mutable holder that always points at the latest context value, so tests
 * observe re-rendered state instead of a stale context snapshot.
 */
interface ContextHolder {
  current: NowPlaying;
}

function Probe({ holder }: { holder: ContextHolder }) {
  const context = useNowPlaying();
  holder.current = context;
  return <div data-testid="uid">{String(context.uid)}</div>;
}

function setup() {
  const holder = {} as ContextHolder;
  const sourceElement = document.createElement("source");

  vi.spyOn(document, "getElementById").mockImplementation((id: string) => {
    if (id === "react-nowplaying") {
      return mockPlayer as unknown as HTMLElement;
    }
    if (id === "react-nowplaying-src") {
      return sourceElement;
    }
    return null;
  });

  const utils = render(
    <NowPlayingContextProvider>
      <Probe holder={holder} />
    </NowPlayingContextProvider>
  );

  return { ...utils, holder, source: sourceElement };
}

describe("NowPlayingContextProvider playback sessions", () => {
  beforeEach(() => {
    playCalls = [];

    mockPlayer = {
      play: vi.fn(() => {
        const pending = deferred<void>();
        playCalls.push(pending);
        return pending.promise;
      }),
      pause: vi.fn(),
      load: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      currentTime: 12,
    };

    (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mockClear();
    (window.URL.revokeObjectURL as ReturnType<typeof vi.fn>).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("plays a blob, tracks its uid and revokes the object URL on stop", async () => {
    const { holder } = setup();

    await act(async () => {
      const result = holder.current.play(new Blob(["audio"]), "audio/mp3", "first");
      playCalls[0].resolve();
      await result;
    });

    expect(holder.current.uid).toBe("first");
    const objectUrl = (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results[0]
      .value as string;
    expect(objectUrl.startsWith("blob:")).toBe(true);
    expect(window.URL.revokeObjectURL).not.toHaveBeenCalled();

    act(() => {
      holder.current.stop();
    });

    expect(holder.current.uid).toBeUndefined();
    expect(mockPlayer.pause).toHaveBeenCalledTimes(1);
    expect(mockPlayer.currentTime).toBe(0);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith(objectUrl);
  });

  it("never revokes a plain string URL on stop or source switch", async () => {
    const { holder, source } = setup();

    await act(async () => {
      const first = holder.current.play("/test.mp3", "audio/mp3", "url-a");
      playCalls[0].resolve();
      await first;
    });

    expect(window.URL.createObjectURL).not.toHaveBeenCalled();
    expect(holder.current.uid).toBe("url-a");
    expect(source.getAttribute("src")).toBe("/test.mp3");

    await act(async () => {
      const second = holder.current.play("https://example.com/other.mp3", "audio/mp3", "url-b");
      playCalls[1].resolve();
      await second;
    });

    expect(holder.current.uid).toBe("url-b");
    expect(window.URL.revokeObjectURL).not.toHaveBeenCalled();

    act(() => {
      holder.current.stop();
    });

    expect(holder.current.uid).toBeUndefined();
    expect(window.URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it("rejects the previous play() promise when a new play supersedes it and keeps the newest uid", async () => {
    const { holder } = setup();

    let firstPlay: Promise<void>;
    let secondPlay: Promise<void>;

    await act(async () => {
      firstPlay = holder.current.play(new Blob(["one"]), "audio/mp3", "one");
      secondPlay = holder.current.play(new Blob(["two"]), "audio/mp3", "two");
      playCalls[1].resolve();
      await secondPlay;
      await expect(firstPlay).rejects.toBeInstanceOf(PlaybackInterruptedError);
    });

    // The first session's object URL is revoked immediately when replaced.
    const firstUrl = (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results[0]
      .value as string;
    const secondUrl = (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results[1]
      .value as string;
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith(firstUrl);
    expect(window.URL.revokeObjectURL).not.toHaveBeenCalledWith(secondUrl);
    expect(holder.current.uid).toBe("two");

    // A late resolution of the stale first player.play() must not touch state.
    await act(async () => {
      playCalls[0].resolve();
    });

    expect(holder.current.uid).toBe("two");
    expect(window.URL.revokeObjectURL).toHaveBeenCalledTimes(1);

    act(() => {
      holder.current.stop();
    });

    expect(holder.current.uid).toBeUndefined();
    expect(window.URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(window.URL.revokeObjectURL).toHaveBeenLastCalledWith(secondUrl);
  });

  it("rejects a pending play() when stop() interrupts it and clears the uid", async () => {
    const { holder } = setup();

    let pendingPlay: Promise<void>;
    await act(async () => {
      pendingPlay = holder.current.play(new Blob(["audio"]), "audio/mp3", "pending");
    });
    expect(holder.current.uid).toBe("pending");
    const objectUrl = (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results[0]
      .value as string;

    await act(async () => {
      holder.current.stop();
      await expect(pendingPlay).rejects.toBeInstanceOf(PlaybackInterruptedError);
    });

    expect(holder.current.uid).toBeUndefined();
    expect(mockPlayer.pause).toHaveBeenCalledTimes(1);
    expect(mockPlayer.currentTime).toBe(0);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith(objectUrl);

    // The stale player.play() settling later has no effect.
    await act(async () => {
      playCalls[0].resolve();
    });

    expect(holder.current.uid).toBeUndefined();
  });

  it("supports MediaSource inputs and treats their object URL like a blob URL", async () => {
    const { holder } = setup();
    const mediaSource = { fake: "media-source" } as unknown as MediaSource;

    await act(async () => {
      const result = holder.current.play(mediaSource, "audio/mp4", "ms");
      playCalls[0].resolve();
      await result;
    });

    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(window.URL.createObjectURL).toHaveBeenCalledWith(mediaSource);
    expect(holder.current.uid).toBe("ms");

    act(() => {
      holder.current.stop();
    });

    expect(window.URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it("releases the object URL and removes the ended listener on unmount, and rejects pending play", async () => {
    const { holder, unmount } = setup();

    let pendingPlay: Promise<void>;
    await act(async () => {
      pendingPlay = holder.current.play(new Blob(["audio"]), "audio/mp3", "unmounting");
    });
    const objectUrl = (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results[0]
      .value as string;

    await act(async () => {
      unmount();
      await expect(pendingPlay).rejects.toBeInstanceOf(PlaybackInterruptedError);
    });

    expect(mockPlayer.removeEventListener).toHaveBeenCalledWith("ended", expect.any(Function));
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith(objectUrl);
  });

  it("clears the uid and revokes the object URL when playback ends naturally", async () => {
    const { holder } = setup();

    await act(async () => {
      const result = holder.current.play(new Blob(["audio"]), "audio/mp3", "ending");
      playCalls[0].resolve();
      await result;
    });

    const objectUrl = (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results[0]
      .value as string;
    expect(holder.current.uid).toBe("ending");

    const onEnded = mockPlayer.addEventListener.mock.calls.find(
      ([eventName]: string[]) => eventName === "ended"
    )?.[1] as () => void;

    act(() => {
      onEnded();
    });

    expect(holder.current.uid).toBeUndefined();
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith(objectUrl);
  });

  it("clears the uid, revokes the URL and rethrows when player.play() rejects", async () => {
    const { holder } = setup();

    let failure: Promise<void>;
    await act(async () => {
      failure = holder.current.play(new Blob(["audio"]), "audio/mp3", "failing");
    });
    const objectUrl = (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results[0]
      .value as string;

    const boom = new DOMException("blocked by autoplay policy", "NotAllowedError");

    await act(async () => {
      playCalls[0].reject(boom);
      await expect(failure).rejects.toBe(boom);
    });

    expect(holder.current.uid).toBeUndefined();
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith(objectUrl);
  });

  it("generates a random uid of the expected length when none is provided", async () => {
    const { holder } = setup();

    await act(async () => {
      const result = holder.current.play(new Blob(["audio"]));
      playCalls[0].resolve();
      await result;
    });

    expect(holder.current.uid).toEqual(expect.any(String));
    expect(holder.current.uid).toHaveLength(7);
  });

  it("survives a rapid chain of plays: only the newest session stays active and each old URL is revoked", async () => {
    const { holder } = setup();

    let first: Promise<void>;
    let second: Promise<void>;
    let third: Promise<void>;

    await act(async () => {
      first = holder.current.play(new Blob(["one"]), "audio/mp3", "one");
      second = holder.current.play(new Blob(["two"]), "audio/mp3", "two");
      third = holder.current.play(new Blob(["three"]), "audio/mp3", "three");

      // Only the most recent player.play() gets to resolve.
      playCalls[2].resolve();
      await third;
      await Promise.all([
        expect(first).rejects.toBeInstanceOf(PlaybackInterruptedError),
        expect(second).rejects.toBeInstanceOf(PlaybackInterruptedError),
      ]);
    });

    const urls = (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mock.results.map(
      (entry) => entry.value as string
    );

    expect(holder.current.uid).toBe("three");
    expect(mockPlayer.load).toHaveBeenCalledTimes(3);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith(urls[0]);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith(urls[1]);
    expect(window.URL.revokeObjectURL).not.toHaveBeenCalledWith(urls[2]);

    // Every stale player.play() resolving late must be a no-op.
    await act(async () => {
      playCalls[0].resolve();
      playCalls[1].resolve();
    });

    expect(holder.current.uid).toBe("three");
    expect(window.URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it("exposes working pause() and resume() controls without changing the uid", async () => {
    const { holder } = setup();

    await act(async () => {
      const result = holder.current.play(new Blob(["audio"]), "audio/mp3", "steady");
      playCalls[0].resolve();
      await result;
    });

    act(() => {
      holder.current.pause?.();
    });
    expect(mockPlayer.pause).toHaveBeenCalledTimes(1);
    expect(holder.current.uid).toBe("steady");

    act(() => {
      holder.current.resume();
    });
    expect(mockPlayer.play).toHaveBeenCalledTimes(2);
    expect(holder.current.uid).toBe("steady");

    // The extra player.play() from resume() resolving must not create a session.
    await act(async () => {
      playCalls[1].resolve();
    });

    expect(holder.current.uid).toBe("steady");
  });
});
