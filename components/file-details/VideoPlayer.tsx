"use client";

import React, { useRef, useState, useEffect, useMemo } from "react";

import {
  MediaPlayer,
  MediaProvider,
  Track,
  useMediaState,
} from "@vidstack/react";
import type { MediaPlayerInstance, MediaErrorDetail } from "@vidstack/react";
import {
  DefaultVideoLayout,
  defaultLayoutIcons,
  DefaultAudioLayout,
} from "@vidstack/react/player/layouts/default";
import { AnimatePresence } from "framer-motion";
import { useAppStore } from "@/lib/store";
import type { SubtitleTrack } from "@/lib/subtitles";
import { srtToVtt } from "@/lib/subtitleUtils";
import { useTranslations } from "next-intl";
import { useUser } from "@/hooks/useUser";

import "@vidstack/react/player/styles/default/theme.css";
import "@vidstack/react/player/styles/default/layouts/video.css";
import "@vidstack/react/player/styles/default/layouts/audio.css";

import { VideoControlsOverlay } from "./video-player/Controls";
import {
  UpNextOverlay,
  NetworkErrorOverlay,
  FormatErrorOverlay,
  ResumePromptOverlay,
  WatermarkOverlay,
} from "./video-player/Overlays";
import { logger } from "@/lib/logger";

interface TimeUpdateDetail {
  currentTime: number;
}

/** Saved progress must exceed this many seconds before a resume prompt shows. */
const RESUME_THRESHOLD_SECONDS = 10;

/** Conversion cache entry: tracks derived from a single original subtitle src. */
interface CachedTrack {
  track: SubtitleTrack;
  blobUrl: string | null;
}

interface VideoAudioPreviewProps {
  src: string;
  title: string;
  type: "video" | "audio";
  poster?: string;
  subtitleTracks?: SubtitleTrack[];
  onEnded?: () => void;
  webViewLink?: string;
}

export default function VideoPlayer({
  src,
  title,
  type,
  poster,
  subtitleTracks,
  onEnded,
  webViewLink,
}: VideoAudioPreviewProps) {
  const {
    videoProgress,
    setVideoProgress,
    addToast,
    isTheaterMode,
    toggleTheaterMode,
    sharePolicy,
  } = useAppStore();
  const user = useUser();
  const playerRef = useRef<MediaPlayerInstance>(null);
  const [networkError, setNetworkError] = useState(false);
  const [formatError, setFormatError] = useState(false);
  const [lastTime, setLastTime] = useState(0);
  const [currentSrc, setCurrentSrc] = useState(src);
  const [retryCount, setRetryCount] = useState(0);
  const [hasResumed, setHasResumed] = useState(false);
  const [processedTracks, setProcessedTracks] = useState<SubtitleTrack[]>([]);
  const [isMobile, setIsMobile] = useState(false);
  const [showResumePrompt, setShowResumePrompt] = useState(false);
  const [resumeTime, setResumeTime] = useState(0);
  const [upNextCountdown, setUpNextCountdown] = useState<number | null>(null);
  const controlsVisible = useMediaState("controlsVisible", playerRef);

  const tPlayer = useTranslations("VideoPlayer");

  /**
   * Conversion cache keyed by the ORIGINAL subtitle src. Converting the same
   * SRT twice (e.g. the track is re-selected after switching videos) reuses the
   * cached VTT blob instead of fetching/converting again. Entries are evicted
   * once no current track references them; the component-level cache also means
   * a slow request resolved after switching videos can never attach its result
   * to the new video (see the `active` guard in the effect below).
   */
  const subtitleCacheRef = useRef<Map<string, CachedTrack>>(new Map());
  /** fileId the mounted player was created for; guards every progress write. */
  const fileIdRef = useRef<string | null>(null);
  /** Whether the current src has already made its resume-prompt decision. */
  const resumeDecidedRef = useRef(false);
  /** fileId the open resume prompt belongs to. */
  const resumeFileIdRef = useRef<string | null>(null);

  useEffect(() => {
    setIsMobile(/iPhone|iPad|iPod|Android/i.test(navigator.userAgent));

    const { isAudioPlaying, toggleAudioPlay } = useAppStore.getState();
    if (isAudioPlaying) {
      toggleAudioPlay();
    }

    const currentPlayer = playerRef.current;
    return () => {
      if (currentPlayer) {
        currentPlayer.pause();
      }
    };
  }, []);

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (upNextCountdown !== null && upNextCountdown > 0) {
      timer = setTimeout(() => setUpNextCountdown(upNextCountdown - 1), 1000);
    } else if (upNextCountdown === 0) {
      setUpNextCountdown(null);
      onEnded?.();
    }
    return () => clearTimeout(timer);
  }, [upNextCountdown, onEnded]);

  useEffect(() => {
    let active = true;
    const cache = subtitleCacheRef.current;
    const tracks = subtitleTracks ?? [];
    // Blob URLs created by this run that never made it into the cache.
    const orphanedUrls: string[] = [];

    // A new set of tracks owns the player now: never keep the previous
    // video's processed subtitles mounted while the new ones resolve.
    setProcessedTracks([]);

    const processTracks = async () => {
      const converted = await Promise.all(
        tracks.map(async (track): Promise<SubtitleTrack> => {
          const cached = cache.get(track.src);
          if (cached) {
            // Same subtitle selected again: reuse the previous conversion,
            // never fetch or create a second blob URL for it.
            return cached.track;
          }

          if (track.src.startsWith("blob:") || track.src.endsWith(".vtt")) {
            const entry: CachedTrack = { track, blobUrl: null };
            cache.set(track.src, entry);
            return track;
          }

          try {
            const response = await fetch(track.src);
            const text = await response.text();

            if (text.trim().startsWith("WEBVTT")) {
              if (active) cache.set(track.src, { track, blobUrl: null });
              return track;
            }

            const vtt = srtToVtt(text);
            const blob = new Blob([vtt], { type: "text/vtt" });
            const url = URL.createObjectURL(blob);
            const processed = { ...track, src: url };

            if (active) {
              cache.set(track.src, { track: processed, blobUrl: url });
            } else {
              // The effect went stale (video switched / unmounted) while the
              // request was in flight: drop the conversion result instead of
              // touching state that now belongs to another video, and release
              // the blob URL it created.
              orphanedUrls.push(url);
              logger.debug(
                "[VideoPlayer] Discarding stale subtitle conversion result",
              );
            }
            return processed;
          } catch (e) {
            logger.error(
              { err: e },
              "[VideoPlayer] Failed to convert subtitle",
            );
            return track;
          }
        }),
      );

      if (!active) {
        orphanedUrls.forEach((url) => URL.revokeObjectURL(url));
        return;
      }

      // Evict conversions no longer referenced by the current track list,
      // releasing their blob URLs so old subtitles don't leak across videos.
      const currentSrcs = new Set(tracks.map((track) => track.src));
      cache.forEach((entry, originalSrc) => {
        if (!currentSrcs.has(originalSrc)) {
          if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
          cache.delete(originalSrc);
        }
      });

      setProcessedTracks(converted);
    };

    processTracks();

    return () => {
      active = false;
    };
  }, [subtitleTracks]);

  // Release every cached blob URL when the player itself unmounts.
  useEffect(() => {
    const cache = subtitleCacheRef.current;
    return () => {
      cache.forEach((entry) => {
        if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
      });
      cache.clear();
    };
  }, []);

  const fileIdMatch = src.match(/fileId=([^&]+)/);
  const fileId = fileIdMatch ? fileIdMatch[1] : null;

  useEffect(() => {
    setCurrentSrc(src);
    setNetworkError(false);
    setFormatError(false);
    setLastTime(0);
    setRetryCount(0);
    setHasResumed(false);
    // The previous file's resume state must never carry into the new video.
    setShowResumePrompt(false);
    setResumeTime(0);
    setUpNextCountdown(null);
    fileIdRef.current = fileId;
    resumeFileIdRef.current = null;
    resumeDecidedRef.current = false;
  }, [src, fileId]);

  const handleRetry = () => {
    if (playerRef.current && playerRef.current.currentTime > 0) {
      setLastTime(playerRef.current.currentTime);
    }
    setNetworkError(false);
    setFormatError(false);
    const separator = src.includes("?") ? "&" : "?";
    const retrySrc = `${src}${separator}retry=${Date.now()}`;
    setCurrentSrc(retrySrc);
  };

  const handleError = (detail: MediaErrorDetail) => {
    logger.warn({ detail }, "[VideoPlayer] Event Error");

    if (playerRef.current && playerRef.current.currentTime > 0) {
      setLastTime(playerRef.current.currentTime);
    }

    if (detail.code === 4) {
      setFormatError(true);
    } else if (detail.code === 2 || detail.code === 3) {
      if (detail.code === 3 && navigator.userAgent.includes("Firefox")) {
        setFormatError(true);
        return;
      }

      if (retryCount < 3) {
        setRetryCount((prev) => prev + 1);
        setTimeout(() => handleRetry(), 1000);
      } else {
        setNetworkError(true);
      }
    } else {
      setFormatError(true);
    }
  };

  const handleCanPlay = () => {
    setNetworkError(false);
    setFormatError(false);
    setRetryCount(0);

    if (hasResumed) return;

    if (lastTime > 0 && playerRef.current) {
      const player = playerRef.current;
      if (Math.abs(player.currentTime - lastTime) > 1) {
        player.currentTime = lastTime;
      }
      player.play().catch(() => {});
      setHasResumed(true);
      return;
    }

    // Decide about the resume prompt exactly once per src, and only for the
    // file the player was actually created with. Once the current video has
    // started playing on its own, a later can-play (e.g. after a stall) must
    // not surface a prompt mid-playback.
    if (resumeDecidedRef.current || !fileId) return;
    resumeDecidedRef.current = true;

    const savedTime = videoProgress[fileId];
    if (savedTime && savedTime > RESUME_THRESHOLD_SECONDS) {
      setResumeTime(savedTime);
      resumeFileIdRef.current = fileId;
      setShowResumePrompt(true);
    }
  };

  const performResume = () => {
    // Bind the action to the file the prompt was shown for: a src change
    // while the overlay was animating out must not seek the new video.
    const targetFileId = resumeFileIdRef.current;
    if (!targetFileId || targetFileId !== fileIdRef.current) return;

    if (playerRef.current && resumeTime > 0) {
      playerRef.current.currentTime = resumeTime;
      setHasResumed(true);
      setShowResumePrompt(false);
      resumeFileIdRef.current = null;
      setTimeout(() => {
        playerRef.current
          ?.play()
          .catch((e) =>
            logger.debug({ err: e }, "[VideoPlayer] Resume play failed"),
          );
      }, 100);
    }
  };

  const skipResume = () => {
    // The "start over" choice clears the progress of the file the prompt
    // belongs to, never whatever file is mounted now.
    const targetFileId = resumeFileIdRef.current;
    if (!targetFileId || targetFileId !== fileIdRef.current) return;

    setVideoProgress(targetFileId, 0);
    setResumeTime(0);
    setShowResumePrompt(false);
    resumeFileIdRef.current = null;
    setHasResumed(true);
    if (playerRef.current) {
      playerRef.current.currentTime = 0;
      setTimeout(() => {
        playerRef.current
          ?.play()
          .catch((e) =>
            logger.debug({ err: e }, "[VideoPlayer] Start over play failed"),
          );
      }, 100);
    }
  };

  const handleTimeUpdate = (detail: TimeUpdateDetail) => {
    const activeFileId = fileIdRef.current;
    if (activeFileId && detail.currentTime > 5 && !showResumePrompt) {
      if (Math.floor(detail.currentTime) % 10 === 0) {
        setVideoProgress(activeFileId, detail.currentTime);
      }
    }
  };

  const getAbsoluteSrc = () => {
    if (typeof window === "undefined") return currentSrc;
    if (currentSrc.startsWith("http")) return currentSrc;
    return `${window.location.origin}${currentSrc}`;
  };

  const uniqueTracks = useMemo(() => {
    const seenLabels = new Set<string>();
    return processedTracks.filter((track: SubtitleTrack) => {
      const labelKey = (track.label || "Subtitle").trim().toLowerCase();
      if (seenLabels.has(labelKey)) return false;
      seenLabels.add(labelKey);
      return true;
    });
  }, [processedTracks]);

  return (
    <div className="relative w-full h-full bg-black flex items-center justify-center rounded-xl overflow-hidden shadow-2xl min-h-[220px] md:min-h-[400px]">
      <MediaPlayer
        ref={playerRef}
        key={currentSrc}
        title={title}
        src={
          title.toLowerCase().endsWith(".mkv")
            ? { src: currentSrc, type: "video/mp4" }
            : currentSrc
        }
        poster={poster?.replace("=s220", "=s1280")}
        aspectRatio={type === "video" ? "16/9" : undefined}
        onEnded={() => {
          const endedFileId = fileIdRef.current;
          if (endedFileId) setVideoProgress(endedFileId, 0);

          if (playerRef.current) {
            const { currentTime, duration } = playerRef.current;
            if (duration > 0 && Math.abs(duration - currentTime) > 1) return;
          }

          if (onEnded && !isMobile) {
            setUpNextCountdown(10);
          } else {
            onEnded?.();
          }
        }}
        onError={handleError}
        onCanPlay={handleCanPlay}
        onTimeUpdate={handleTimeUpdate}
        onWaiting={() => logger.debug("[VideoPlayer] Buffering...")}
        onPlaying={() => logger.debug("[VideoPlayer] Playing")}
        logLevel="silent"
        className="w-full h-full ring-media-focus"
        crossOrigin="anonymous"
        autoplay={false}
        playsInline
        load={isMobile ? "idle" : "eager"}
        posterLoad="visible"
        preload="auto"
        streamType="on-demand"
        storage="local-storage"
        keyDisabled={false}
        fullscreenOrientation="landscape"
      >
        <MediaProvider>
          {type === "video" && poster && (
            <div className="vds-poster w-full h-full absolute inset-0 object-cover" />
          )}
          {type === "video" &&
            uniqueTracks.map((track: SubtitleTrack) => (
              <Track
                key={track.src}
                id={track.src}
                src={track.src}
                kind={track.kind}
                label={track.label}
                lang={track.srcLang}
                default={track.default}
              />
            ))}
        </MediaProvider>

        {type === "video" ? (
          <DefaultVideoLayout
            thumbnails={poster?.replace("=s220", "=s1280")}
            icons={defaultLayoutIcons}
            noModal={isMobile}
            className="vds-video-layout"
          />
        ) : (
          <DefaultAudioLayout icons={defaultLayoutIcons} />
        )}

        {type === "video" && (
          <VideoControlsOverlay
            controlsVisible={controlsVisible}
            isMobile={isMobile}
            isTheaterMode={isTheaterMode}
            webViewLink={webViewLink}
            preventDownload={sharePolicy?.preventDownload}
            getAbsoluteSrc={getAbsoluteSrc}
            onCopyUrl={() => {
              navigator.clipboard.writeText(getAbsoluteSrc());
              addToast({ message: "URL Stream disalin!", type: "success" });
            }}
            onToggleTheater={toggleTheaterMode}
          />
        )}

        {sharePolicy?.hasWatermark && (
          <WatermarkOverlay
            watermarkText={sharePolicy.watermarkText}
            userEmail={user?.email}
            userName={user?.name}
          />
        )}
      </MediaPlayer>

      <AnimatePresence>
        {upNextCountdown !== null && (
          <UpNextOverlay
            countdown={upNextCountdown}
            onCancel={() => setUpNextCountdown(null)}
            onPlayNow={() => {
              setUpNextCountdown(null);
              onEnded?.();
            }}
            tPlayer={tPlayer}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {networkError && (
          <NetworkErrorOverlay lastTime={lastTime} onRetry={handleRetry} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {formatError && (
          <FormatErrorOverlay
            currentSrc={currentSrc}
            getAbsoluteSrc={getAbsoluteSrc}
            tPlayer={tPlayer}
            webViewLink={webViewLink}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showResumePrompt && (
          <ResumePromptOverlay
            resumeTime={resumeTime}
            onResume={performResume}
            onSkip={skipResume}
            tPlayer={tPlayer}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
