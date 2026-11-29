import { useCallback, useEffect, useRef, useState } from "react";
import type { JamParams, MixerState } from "./useJamEngine";
import { buildJamMidi } from "../lib/exportMidi";
import { renderJamToWav, type OfflineRenderer } from "../lib/renderJamToWav";
import { snapshotMixer } from "../lib/mixer";

export interface JamExportSnapshot {
  params: JamParams;
  mixer: MixerState;
  bars?: number;
}

export interface UseJamExportOptions {
  /** Alternative offline renderer — tests inject a synthetic one. */
  renderer?: OfflineRenderer;
}

/**
 * Owns the Studio's WAV/MIDI export lifecycle.
 *
 * Key guarantees:
 *  - Each export freezes a deep copy of `params`/`mixer` at the moment it
 *    is initiated, so dragging a fader or toggling mute while the async
 *    render is running cannot change the file that comes out.
 *  - Rapid repeated WAV clicks supersede each other: the newest request
 *    wins, older in-flight renders are aborted and their results (and
 *    state updates) are discarded — no parameter cross-talk between two
 *    overlapping exports.
 *  - On unmount, in-flight renders are aborted and no state is written
 *    afterwards; the preview object URL is revoked.
 */
export function useJamExport(options: UseJamExportOptions = {}) {
  const [wavPreviewUrl, setWavPreviewUrl] = useState<string | null>(null);
  const [wavRendering, setWavRendering] = useState(false);
  const [wavError, setWavError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const rendererRef = useRef(options.renderer);
  rendererRef.current = options.renderer;

  // StrictMode runs setup → cleanup → setup, so re-mark mounted on setup
  // rather than relying on the initial ref value alone.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Final unmount cleanup: abort any render still running so its eventual
  // resolution observes the abort and stays silent, and release the
  // preview URL. The per-mount cleanup above only flips the flag, so this
  // effect (also mount/unmount scoped, StrictMode-safe) owns the resources.
  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const isStale = useCallback((requestId: number) => {
    return requestId !== requestIdRef.current || !mountedRef.current;
  }, []);

  const renderWav = useCallback(
    async (snapshot: JamExportSnapshot) => {
      // Freeze everything before the first await.
      const frozenParams: JamParams = { ...snapshot.params };
      const frozenMixer: MixerState = snapshotMixer(snapshot.mixer);
      const bars = snapshot.bars ?? 8;

      // Supersede any render already in flight.
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const requestId = ++requestIdRef.current;

      if (mountedRef.current) {
        setWavRendering(true);
        setWavError(null);
      }

      try {
        const blob = await renderJamToWav(frozenParams, {
          mixer: frozenMixer,
          bars,
          renderer: rendererRef.current,
          signal: controller.signal,
        });
        if (isStale(requestId)) return;
        const url = URL.createObjectURL(blob);
        const previous = previewUrlRef.current;
        previewUrlRef.current = url;
        // Revoke the old preview URL directly (rather than inside a state
        // updater) so it is released exactly once even under React's
        // double-invoked updaters in StrictMode.
        if (previous) URL.revokeObjectURL(previous);
        setWavPreviewUrl(url);
      } catch (err) {
        if (isStale(requestId)) return;
        setWavError(err instanceof Error ? err.message : "Could not render audio");
      } finally {
        if (requestId === requestIdRef.current && mountedRef.current) {
          setWavRendering(false);
        }
      }
    },
    [isStale]
  );

  const downloadWav = useCallback((filename: string) => {
    if (!previewUrlRef.current) return;
    const a = document.createElement("a");
    a.href = previewUrlRef.current;
    a.download = filename;
    a.click();
  }, []);

  /** Synchronous, but still snapshots first so a MIDI file always matches
   * the mixer as it was at the instant the download was requested. */
  const downloadMidi = useCallback((snapshot: JamExportSnapshot, filename: string) => {
    const blob = buildJamMidi(
      { ...snapshot.params },
      { mixer: snapshotMixer(snapshot.mixer), bars: snapshot.bars ?? 8 }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    // Delay revoke: some browsers cancel a download whose object URL is
    // revoked before the click is processed.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  return {
    wavPreviewUrl,
    wavRendering,
    wavError,
    renderWav,
    downloadWav,
    downloadMidi,
  };
}
