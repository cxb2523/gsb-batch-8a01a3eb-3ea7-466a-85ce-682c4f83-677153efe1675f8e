"use client";

import React from "react";
import { silence } from "./lib/contants";
import { randomId } from "./lib/utils";

/**
 * Error used to reject the promise returned by `play` when its playback
 * session is superseded by a newer `play` call or cancelled via `stop`
 * before the media element finished starting.
 */
class PlaybackInterruptedError extends Error {
  constructor(message = "Playback was interrupted by a newer play() or stop() call.") {
    super(message);
    this.name = "PlaybackInterruptedError";
  }
}

/**
 * A single playback session. Only the most recently created session is
 * considered active; every older session is ended before a new one starts.
 */
interface PlaybackSession {
  /**
   * Monotonically increasing identifier of the session.
   */
  id: number;
  /**
   * The source URL the session attached to the media element.
   */
  url: string;
  /**
   * Whether `url` was created with `URL.createObjectURL` and therefore has
   * to be released with `URL.revokeObjectURL`. String URLs are never revoked.
   */
  isObjectUrl: boolean;
  /**
   * Rejects the promise returned by this session's `play` call if the
   * session is superseded while playback is still starting.
   */
  reject: (error: Error) => void;
}

/**
 * React context for managing audio playback, including playing, stopping, and resuming audio tracks.
 * This context provides a way to control audio playback and track the current playing audio.
 */
interface NowPlayingContext extends Partial<Omit<HTMLAudioElement, "play">> {
  /**
   * The HTMLAudioElement being used for playback.
   */
  player: HTMLAudioElement | undefined;

  /**
   * Plays the given audio. If the audio is not a string, it will be converted to a blob URL.
   *
   * Each call starts a new playback session. Starting another `play` or calling
   * `stop` ends the previous session: its blob URL is revoked and the promise
   * returned by the previous `play` call rejects with a `PlaybackInterruptedError`.
   *
   * @param audio The audio source to play. Can be a MediaSource, Blob, or a string URL.
   * @param type The MIME type of the audio. Defaults to "audio/mp3".
   * @param uid An optional unique identifier for the audio source.
   * @returns A promise that resolves when the audio starts playing.
   */
  play: (audio: MediaSource | Blob | string, type?: string, uid?: string) => Promise<void>;

  /**
   * Pauses audio playback at the current position.
   */
  pause?: () => void;

  /**
   * Resumes audio playback from the current position.
   */
  resume: () => void;

  /**
   * Stops the audio playback and resets the player's currentTime to 0.
   */
  stop: () => void;

  /**
   * An optional unique identifier for the currently playing audio source.
   */
  uid: string | undefined;
}

/**
 * Props for the NowPlayingContextProvider component, including children React nodes.
 */
interface NowPlayingContextInterface {
  children: React.ReactNode;
}

const NowPlayingContext = React.createContext({} as NowPlayingContext);

/**
 * Provides a React context for managing audio playback within the app.
 * This component sets up the audio player and source elements, and provides play, stop, and resume functions.
 */
const NowPlayingContextProvider = ({ children }: NowPlayingContextInterface) => {
  const [player, setPlayer] = React.useState<HTMLAudioElement>();
  const [source, setSource] = React.useState<HTMLSourceElement>();
  const [uid, setUid] = React.useState<string>();

  /**
   * The only playback session allowed to affect state at any given time.
   * Kept in a ref so that asynchronous play() resolutions can tell whether
   * they still belong to the active session without triggering re-renders.
   */
  const activeSessionRef = React.useRef<PlaybackSession | null>(null);
  const sessionSequenceRef = React.useRef(0);
  /**
   * Set to false on unmount so that async play() resolutions and event
   * handlers never call setState on an unmounted component.
   */
  const mountedRef = React.useRef(true);

  /**
   * Ends the given session. Only the currently active session is torn down,
   * so stale asynchronous callbacks can never revoke a newer session's URL
   * or roll the uid back to an older value.
   */
  const endSession = React.useCallback(
    (session: PlaybackSession | null, options: { rejectWith?: Error } = {}) => {
      if (!session) return;
      if (activeSessionRef.current === session) {
        activeSessionRef.current = null;
      }
      if (session.isObjectUrl) {
        window.URL.revokeObjectURL(session.url);
      }
      if (options.rejectWith) {
        session.reject(options.rejectWith);
      }
    },
    []
  );

  React.useEffect(() => {
    mountedRef.current = true;

    const player = document.getElementById("react-nowplaying") as HTMLAudioElement;
    const source = document.getElementById("react-nowplaying-src") as HTMLSourceElement;

    /**
     * Natural end of playback: the session is over, so its blob URL can be
     * released and the uid cleared. The play() promise has already settled
     * by the time "ended" fires, so nothing is rejected here.
     */
    const onEnded = () => {
      endSession(activeSessionRef.current);
      if (mountedRef.current) {
        setUid(undefined);
      }
    };

    player.addEventListener("ended", onEnded);

    setPlayer(player);
    setSource(source);

    return () => {
      mountedRef.current = false;
      player.removeEventListener("ended", onEnded);
      /**
       * Reject any play() promise still in flight and release the current
       * blob URL. No setState runs from here or from the rejected callbacks.
       */
      endSession(activeSessionRef.current, { rejectWith: new PlaybackInterruptedError() });
    };
  }, [endSession]);

  const play = React.useCallback(
    async (audio: MediaSource | Blob | string, type = "audio/mp3", uid?: string): Promise<void> => {
      if (!player || !source) return;

      /**
       * Any session still in flight is superseded: revoke its blob URL and
       * reject its play() promise before starting the new session.
       */
      endSession(activeSessionRef.current, { rejectWith: new PlaybackInterruptedError() });

      const sessionId = ++sessionSequenceRef.current;
      setUid(uid ?? randomId(7));

      const isObjectUrl = typeof audio !== "string";
      const url = isObjectUrl ? window.URL.createObjectURL(audio) : (audio as string);

      /**
       * Settles (rejects) when the session is interrupted by a newer
       * play()/stop(). It is raced against player.play() below, so the
       * rejection is always consumed by the promise returned to the caller.
       */
      let rejectSession!: (error: Error) => void;
      const interrupted = new Promise<never>((_, reject) => {
        rejectSession = reject;
      });

      const session: PlaybackSession = { id: sessionId, url, isObjectUrl, reject: rejectSession };
      activeSessionRef.current = session;

      source.src = url;
      source.type = type;

      /**
       * Required to make iOS devices load the audio from the blob URL.
       */
      player.load();

      try {
        await Promise.race([player.play(), interrupted]);
      } catch (error) {
        if (activeSessionRef.current === session) {
          /**
           * The active session failed on its own (e.g. autoplay policy): end
           * it, release its URL and clear the uid. Interrupted sessions were
           * already torn down by the intervening play()/stop().
           */
          endSession(session);
          if (mountedRef.current) {
            setUid(undefined);
          }
        }
        throw error;
      }
    },
    [player, source, endSession]
  );

  const stop = React.useCallback(() => {
    if (!player) return;

    endSession(activeSessionRef.current, { rejectWith: new PlaybackInterruptedError() });
    setUid(undefined);
    player.pause();
    player.currentTime = 0;
  }, [player, endSession]);

  const resume = React.useCallback(() => {
    if (!player) return;

    player.play().catch(() => {
      /* autoplay rejections on resume are non-fatal and observable on the player */
    });
  }, [player]);

  const pause = React.useCallback(() => {
    player?.pause();
  }, [player]);

  return (
    <NowPlayingContext.Provider
      value={{
        ...player,
        player,
        play,
        pause,
        resume,
        stop,
        uid,
      }}
    >
      {children}
      <audio id="react-nowplaying">
        <source id="react-nowplaying-src" src={silence} type={"audio/mp3"} />
      </audio>
    </NowPlayingContext.Provider>
  );
};

/**
 * Custom hook to access the NowPlaying context.
 * @returns The NowPlayingContext with audio playback control functions.
 */
function useNowPlaying() {
  return React.useContext(NowPlayingContext);
}

export { NowPlayingContextProvider, useNowPlaying, PlaybackInterruptedError };
