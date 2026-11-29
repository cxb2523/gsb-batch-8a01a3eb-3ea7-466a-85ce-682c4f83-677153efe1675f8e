/**
 * downloadService.ts
 *
 * @kesha-antonov/react-native-background-downloader v3.2.6 — verified API:
 *
 *   import { download, completeHandler, directories, checkForExistingDownloads } from '...'
 *
 *   download({ id, url, destination, headers?, metadata? })
 *     .begin(({ expectedBytes, headers }) => {})   ← note: expectedBytes not bytesTotal
 *     .progress(({ bytesDownloaded, bytesTotal }) => {})
 *     .done(({ bytesDownloaded, bytesTotal }) => {})
 *     .error(({ error, errorCode }) => {})
 *
 *   directories.documents  — documents path
 *   checkForExistingDownloads() — returns Promise<DownloadTask[]>
 *   completeHandler(id)    — required on iOS after done
 *
 *   task.pause() / task.resume() / task.stop() — synchronous, no await
 *
 * Download lifecycle invariants (bulk series downloads):
 *   • pause    — cancels the blob-util task, keeps the partial file, records
 *                the real on-disk byte count so a resume can Range from it.
 *   • resume   — sends `Range: bytes=<size>-` against the bytes actually on
 *                disk and appends to the same path; progress/total are offset
 *                by the existing byte count and never go backwards. If the
 *                server answers 200 (ignores Range) the partial+full body is
 *                thrown away and the file restarts from zero.
 *   • retry    — deletes leftover bytes first, then downloads from zero.
 *   • delete   — stops the task, removes the row from storage immediately and
 *                ignores every later progress/done/error callback, so a row
 *                can never be resurrected and no half file is left behind.
 */

import {
  download,
  completeHandler,
  directories,
  checkForExistingDownloads,
  setConfig,
} from '@kesha-antonov/react-native-background-downloader';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {Linking, Platform} from 'react-native';
import {DownloadItem, ContentItem} from '../types';
import {storage, storageKeys, getSettings} from '../storage';
import {AKWAM_BASE_URL, AKWAM_REFERER} from '../constants/endpoints';

// Enable native download logs so we can see exactly what's happening
setConfig({ isLogsEnabled: true, progressInterval: 1000 });

// Platform-aware User-Agent — some servers fingerprint the UA and reject mismatched platforms
const DOWNLOAD_UA = Platform.OS === 'ios'
  ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
  : 'Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

// ─── Task type ────────────────────────────────────────────────────────────
type AnyTask = ReturnType<typeof download>;

// ─── In-memory task registry ──────────────────────────────────────────────
//
// blob-util tasks are untyped thenables whose callbacks may fire long after
// the user paused or deleted the row. Every async callback therefore carries
// the token of the attempt that created it; a callback may only touch storage
// or notify listeners while its token is still the registered one.
type BlobTaskEntry = {task: any; token: number};

const activeTasks = new Map<string, any>(); // background-downloader tasks (restore only)
const blobTasks   = new Map<string, BlobTaskEntry>(); // blob-util StatefulPromise tasks

// Ids the user deleted. Late progress/done/error callbacks must never bring
// them back, notify listeners, or recreate a file.
const deletedIds = new Set<string>();

// Ids currently being prepared (stat/unlink awaits happen before the task is
// registered) — prevents a second action from racing a first one.
const startingIds = new Set<string>();

// Concurrent startDownload() calls for the same series episode share one
// promise, so a double tap can never create two parallel tasks.
const startPromises = new Map<string, Promise<DownloadItem>>();

// Tasks whose native cancel is still unwinding. Starting a new request (or
// deleting the file) while the old stream still holds the file open would
// corrupt it, so every follow-up action waits on this first.
const pendingCancels = new Map<string, Promise<void>>();

// Bumped by every explicit user action (pause/delete). A running task captures
// it and refuses to auto-restart (Range→200 fallback) if the user intervened
// in the meantime.
const opSeq = new Map<string, number>();

const bumpOp = (id: string) => opSeq.set(id, (opSeq.get(id) || 0) + 1);

let taskTokenSeq = 0;
let downloadIdSeq = 0;

// ─── Change listeners ─────────────────────────────────────────────────────
type Listener = () => void;
const listeners = new Set<Listener>();

export const subscribeDownloads = (fn: Listener) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

const notify = () => listeners.forEach(fn => fn());

// ─── Persistence ──────────────────────────────────────────────────────────
export const getDownloadState = (): DownloadItem[] => {
  try {
    const raw = storage.getString(storageKeys.DOWNLOADS_LIST);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const saveDownloadState = (items: DownloadItem[]) => {
  storage.set(storageKeys.DOWNLOADS_LIST, JSON.stringify(items));
};

const updateItem = (id: string, patch: Partial<DownloadItem>) => {
  // A deleted row must never be written back or trigger a notification.
  if (deletedIds.has(id)) return;
  const items = getDownloadState();
  const idx = items.findIndex(d => d.id === id);
  if (idx === -1) return;
  items[idx] = {...items[idx], ...patch};
  saveDownloadState(items);
  notify();
};

// ─── Small async helpers ──────────────────────────────────────────────────
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const clamp01 = (n: number) =>
  !Number.isFinite(n) || n < 0 ? 0 : n > 1 ? 1 : n;

const isCancelError = (e: any) =>
  e?.name === 'ReactNativeBlobUtilCanceledFetch' ||
  e?.message === 'canceled' ||
  e?.message === 'cancelled';

const isCurrentTask = (id: string, token: number) =>
  blobTasks.get(id)?.token === token;

const statSize = async (path?: string): Promise<number> => {
  if (!path) return 0;
  try {
    if (!(await ReactNativeBlobUtil.fs.exists(path))) return 0;
    const stat = await ReactNativeBlobUtil.fs.stat(path);
    return Number(stat.size) || 0;
  } catch {
    return 0;
  }
};

/**
 * Size of the file on disk, or `null` when the filesystem could not tell us
 * (missing API, permission error, …). `null` must never be confused with an
 * empty file: completion logic falls back to tracked progress in that case.
 */
const tryStatSize = async (path?: string): Promise<number | null> => {
  if (!path) return null;
  try {
    if (!(await ReactNativeBlobUtil.fs.exists(path))) return 0;
    const stat = await ReactNativeBlobUtil.fs.stat(path);
    const size = Number(stat?.size);
    return Number.isFinite(size) ? size : null;
  } catch {
    return null;
  }
};

const removeFile = async (path?: string) => {
  if (!path) return;
  // Retry a few times: on pause/delete the native layer may still be closing
  // its FileOutputStream, so the first unlink can race an open handle.
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      if (await ReactNativeBlobUtil.fs.exists(path)) {
        await ReactNativeBlobUtil.fs.unlink(path);
      }
    } catch (e) {
      console.warn('[Download] unlink error:', path, e);
    }
    if (!(await ReactNativeBlobUtil.fs.exists(path))) return;
    await delay(150);
  }
  console.warn('[Download] could not remove file:', path);
};

/** Wait until the native request has released its destination file handle. */
const settleTask = async (task: any) => {
  try {
    await task;
  } catch {
    /* cancellation rejects the promise — expected */
  }
  await delay(150);
};

/** Remember that a task is still unwinding after a cancel. */
const trackCancel = (id: string, task: any): Promise<void> => {
  const pending = settleTask(task).finally(() => {
    if (pendingCancels.get(id) === pending) pendingCancels.delete(id);
  });
  pendingCancels.set(id, pending);
  return pending;
};

const awaitPendingCancel = async (id: string) => {
  const p = pendingCancels.get(id);
  if (p) await p;
};

const scheduleDeletedIdCleanup = (id: string) => {
  // Keep the tombstone long enough to swallow native callbacks that were
  // already queued when the user hit delete, then release it.
  const handle: any = setTimeout(() => deletedIds.delete(id), 60_000);
  if (handle && typeof handle.unref === 'function') handle.unref();
};

// ─── Duplicate detection ──────────────────────────────────────────────────
// The same episode requested twice must share one entry and one task.
// contentId is the series/movie id; title is the episode title — together
// they identify an episode regardless of which flow (bulk modal or single
// episode) or quality label initiated it.
const itemKey = (contentId: string, title: string) =>
  `${contentId}\u0000${title ?? ''}`;

const stateKey = (d: DownloadItem) => itemKey(d.contentId, d.title);

// External (handed-off) rows are metadata only — they must never swallow a
// real in-app download of the same episode.
const findReusable = (key: string, quality: string) =>
  getDownloadState().find(d =>
    stateKey(d) === key &&
    d.status !== 'external' &&
    // A finished episode is reusable for a repeat tap at the same quality, but
    // an explicit request for a different quality must still produce a row.
    (d.status !== 'completed' || d.quality === quality),
  );

// ─── Destination path ─────────────────────────────────────────────────────
const getDestPath = (id: string) =>
  `${directories.documents}/downloads/${id}.mp4`;

const baseHeaders = () => ({
  'User-Agent': DOWNLOAD_UA,
  'Referer': AKWAM_REFERER,
  'Origin': AKWAM_BASE_URL,
});

// ─── Attach handlers to a background-downloader task (restored on start) ──
const attachHandlers = (task: AnyTask, id: string) => {
  task
    .begin(({expectedBytes}: {expectedBytes: number}) => {
      // 'expectedBytes' is the correct param name from the native begin event
      updateItem(id, {totalBytes: expectedBytes, status: 'downloading'});
    })
    .progress(({bytesDownloaded, bytesTotal}: {bytesDownloaded: number; bytesTotal: number}) => {
      const progress = bytesTotal > 0 ? clamp01(bytesDownloaded / bytesTotal) : 0;
      updateItem(id, {
        progress,
        downloadedBytes: bytesDownloaded,
        totalBytes: bytesTotal,
        status: 'downloading',
      });
    })
    .done(({bytesDownloaded, bytesTotal}: {bytesDownloaded: number; bytesTotal: number}) => {
      if (deletedIds.has(id)) {
        activeTasks.delete(id);
        return;
      }
      const destPath = getDestPath(id);
      updateItem(id, {
        status: 'completed',
        progress: 1,
        downloadedBytes: bytesDownloaded,
        totalBytes: bytesTotal,
        localPath: `file://${destPath}`,
        destinationPath: destPath,
      });
      activeTasks.delete(id);
      completeHandler(id); // required on iOS
    })
    .error(({error, errorCode}: {error: string; errorCode: number}) => {
      console.warn('[Download] task error:', error, errorCode);
      updateItem(id, {status: 'failed', errorMessage: String(error)});
      activeTasks.delete(id);
    });
};

// ─── Restore interrupted downloads on app start ───────────────────────────
export const restoreDownloads = async () => {
  try {
    const lostTasks = await checkForExistingDownloads();
    const items = getDownloadState();
    for (const task of lostTasks) {
      const item = items.find(d => d.id === task.id);
      if (!item || item.status === 'completed' || item.status === 'external') {
        task.stop();
        continue;
      }
      attachHandlers(task, item.id);
      activeTasks.set(item.id, task);
      updateItem(item.id, {status: 'downloading'});
    }
  } catch (e) {
    console.warn('[Download] restoreDownloads error:', e);
  }
};

// ─── Shared task runner (start / resume / retry all funnel through here) ──
//
// `startOffset` is the number of bytes already present at `destPath`.
//   startOffset === 0  → fresh download, truncate whatever is on disk
//   startOffset  >  0  → Range request, append to the same file
//
// Progress is always derived from (startOffset + received), so it continues
// from where the paused download left off instead of jumping back to zero.
//
// If the server ignores Range and answers 200, the partial file plus the full
// body must not be concatenated. We cancel the request, delete the file and
// restart cleanly from byte 0 (progress reset) — see `restartFresh` below.
const runTask = (
  id: string,
  videoUrl: string,
  destPath: string,
  startOffset: number,
  priorProgress = 0,
  knownTotal = 0,
) => {
  if (deletedIds.has(id) || blobTasks.has(id)) return;

  const token = ++taskTokenSeq;
  const progressFloor = clamp01(priorProgress);
  const gen = opSeq.get(id) || 0;
  const userIntervened = () => (opSeq.get(id) || 0) !== gen;

  const headers: Record<string, string> = {...baseHeaders()};
  if (startOffset > 0) headers['Range'] = `bytes=${startOffset}-`;

  let statusCode = 0;
  // Set when a ranged request was answered with 200 (server ignored Range and
  // sent the whole body from byte 0). We cancel it, throw the appended result
  // away and re-download from scratch.
  let servedWholeBody = false;
  let restartPlanned = false;

  const task: any = ReactNativeBlobUtil.config({
    path: destPath,
    fileCache: true,
    // Truncate when starting from zero; append only when resuming a partial
    // file with a Range request.
    overwrite: startOffset === 0,
    indicator: true,
    trusty: true, // fixes SSL CertPathValidatorException on older Android/MIUI
  }).fetch('GET', videoUrl, headers);

  const requestRestart = () => {
    if (restartPlanned) return;
    restartPlanned = true;
    // Cancel; the rejection lands in .catch below, which restarts from zero.
    try {
      task.cancel();
    } catch {
      /* already settled */
    }
  };

  const restartFresh = async () => {
    // The user may have paused/deleted while the request unwound — never
    // override that with an automatic restart.
    if (deletedIds.has(id) || userIntervened()) return;
    updateItem(id, {
      status: 'downloading',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: undefined,
      errorMessage: undefined,
    });
    // The native file stream may still be closing; give it a beat so the
    // appended bytes are not recreated after the unlink.
    await delay(150);
    if (deletedIds.has(id) || userIntervened()) return;
    await removeFile(destPath);
    if (deletedIds.has(id) || userIntervened() || blobTasks.has(id)) return;
    runTask(id, videoUrl, destPath, 0, 0, 0);
  };

  const httpStatusOf = (res: any): number => {
    if (statusCode) return statusCode;
    const info = res?.respInfo ?? (typeof res?.info === 'function' ? res.info() : null);
    return info && typeof info.status === 'number' ? info.status : 0;
  };

  // Snapshot the HTTP status as soon as the native layer reports it. A 200
  // answer to a ranged request means the server ignored Range and is sending
  // the full body from byte 0; appending it after the partial file would
  // corrupt the result. Stop it immediately and restart from zero.
  if (typeof task.stateChange === 'function') {
    task.stateChange((info: any) => {
      if (!info || typeof info.status !== 'number') return;
      statusCode = info.status;
      if (startOffset > 0 && statusCode === 200) {
        servedWholeBody = true;
        if (!deletedIds.has(id)) {
          updateItem(id, {
            status: 'downloading',
            progress: 0,
            downloadedBytes: 0,
            errorMessage: undefined,
          });
        }
        requestRestart();
      }
    });
  }

  task.progress({interval: 500}, (received: number, total: number) => {
    // A rejected/aborted attempt must not report any progress.
    if (!isCurrentTask(id, token) || restartPlanned) return;
    const hasTotal = total > 0;
    const downloaded = startOffset + (received > 0 ? received : 0);
    // For a 206 response `total` is the size of the remainder, so the full
    // size is offset + total. Prefer the previously known full size when we
    // have it — it is immune to servers that report an odd remainder.
    const inferredTotal = hasTotal ? startOffset + total : 0;
    const totalBytes = knownTotal > 0
      ? Math.max(knownTotal, downloaded)
      : (inferredTotal > 0 ? inferredTotal : undefined);
    // Never move the bar backwards: a resumed segment starts at the offset
    // that was already on disk, which can round a hair below the last
    // persisted progress value.
    const ratio = totalBytes ? clamp01(downloaded / totalBytes) : progressFloor;
    updateItem(id, {
      progress: Math.max(ratio, progressFloor),
      downloadedBytes: downloaded,
      ...(totalBytes ? {totalBytes} : {}),
      status: 'downloading',
    });
  });

  blobTasks.set(id, {task, token});

  task
    .then(async (res: any) => {
      if (!isCurrentTask(id, token)) return; // paused/deleted meanwhile
      blobTasks.delete(id);

      const status = httpStatusOf(res);

      // Server ignored Range and appended the whole body after the partial
      // file: discard it and start over from byte 0.
      if (servedWholeBody || (startOffset > 0 && status === 200)) {
        await restartFresh();
        return;
      }

      // 416 = the requested range is not satisfiable (stale file on disk, or a
      // file larger than the remote). Restart cleanly.
      if (status === 416) {
        await restartFresh();
        return;
      }

      // blob-util treats 4xx/5xx as a successful response whose body is the
      // error page; never let that become the "downloaded" video.
      if (status >= 400) {
        await removeFile(destPath);
        updateItem(id, {status: 'failed', errorMessage: `HTTP ${status}`});
        return;
      }

      const finalSize = await tryStatSize(destPath);

      // If we hold fewer bytes than the offset we resumed from, the "append"
      // did not really append (or the file was replaced). Do not mark a short
      // file complete — restart cleanly instead.
      if (finalSize !== null && finalSize < startOffset) {
        await restartFresh();
        return;
      }

      // Fallback corruption detection for the case where the HTTP status
      // never reached us but we know the full file size from earlier runs:
      // a 200 response appended after the partial file overshoots it.
      const duplicated =
        startOffset > 0 &&
        knownTotal > 0 &&
        finalSize !== null &&
        finalSize > knownTotal + Math.max(4096, knownTotal * 0.001);
      if (duplicated) {
        await restartFresh();
        return;
      }

      const tracked = getDownloadState().find(d => d.id === id);
      const completedBytes = finalSize ?? tracked?.downloadedBytes ?? 0;

      if (completedBytes === 0) {
        updateItem(id, {status: 'failed', errorMessage: 'Downloaded file is empty.'});
        return;
      }

      // A completed shorter-than-total file means the transfer was cut off.
      if (finalSize !== null && knownTotal > 0 && finalSize < knownTotal) {
        updateItem(id, {status: 'failed', errorMessage: 'Download incomplete.'});
        return;
      }

      console.log('[Download] done:', id, res?.path?.() ?? destPath);
      updateItem(id, {
        status: 'completed',
        progress: 1,
        downloadedBytes: completedBytes,
        totalBytes: knownTotal > 0 ? Math.max(knownTotal, completedBytes) : completedBytes,
        localPath: `file://${destPath}`,
        destinationPath: destPath,
        errorMessage: undefined,
      });
    })
    .catch(async (e: any) => {
      if (!isCurrentTask(id, token)) return; // pause/delete already handled it
      blobTasks.delete(id);

      if (restartPlanned) {
        // Deliberate cancel of a Range-ignoring response — restart cleanly.
        await restartFresh();
        return;
      }
      if (isCancelError(e)) {
        updateItem(id, {status: 'paused'});
      } else {
        console.warn('[Download] error:', e);
        updateItem(id, {status: 'failed', errorMessage: String(e?.message || e)});
      }
    });
};

// ─── Launch helper (guards against duplicate/concurrent runs) ─────────────
const launchTask = async (
  id: string,
  videoUrl: string,
  destPath: string,
  startOffset: number,
  patch: Partial<DownloadItem>,
  priorProgress = 0,
  knownTotal = 0,
) => {
  if (deletedIds.has(id)) return;
  // Already running or mid-preparation → never start a second parallel task.
  if (blobTasks.has(id) || startingIds.has(id)) return;

  // Capture the user-action generation: if the user pauses/deletes while we
  // are still preparing (stat/unlink awaits), we must not launch afterwards.
  const gen = opSeq.get(id) || 0;
  const userIntervened = () => (opSeq.get(id) || 0) !== gen;

  startingIds.add(id);
  try {
    // A pause/delete may still be unwinding its native cancel. Wait so the
    // new request can never share the destination file with the old stream.
    if (pendingCancels.has(id)) await awaitPendingCancel(id);
    if (deletedIds.has(id) || userIntervened()) return;

    if (startOffset === 0) {
      // Retry/start must begin with no leftover bytes so nothing is duplicated.
      await removeFile(destPath);
    }
    if (deletedIds.has(id) || userIntervened()) return;
    updateItem(id, {...patch, destinationPath: destPath});
    if (deletedIds.has(id) || userIntervened() || blobTasks.has(id)) return;
    runTask(id, videoUrl, destPath, startOffset, priorProgress, knownTotal);
  } finally {
    startingIds.delete(id);
  }
};

// ─── Start a new download (Akwam MP4 — blob-util) ─────────────────────────
export const startDownload = async (
  item: ContentItem,
  mp4Url: string,
  quality = 'auto',
  seriesId?: string,
  seriesTitle?: string,
): Promise<DownloadItem> => {
  const key = itemKey(item.id, item.Title);

  // Same episode requested again: reuse the existing row. Never create a
  // second entry, and never start a parallel task — an in-flight download
  // continues untouched, a failed one retries, and a paused one resumes from
  // its saved offset.
  const existing = findReusable(key, quality);
  if (existing) {
    if (existing.status === 'failed') {
      await retryDownload(existing.id);
    } else if (existing.status === 'paused') {
      await resumeDownload(existing.id);
    }
    return existing;
  }

  // Another start for the same episode is still in flight → share its promise.
  const inFlight = startPromises.get(key);
  if (inFlight) return inFlight;

  const run = async (): Promise<DownloadItem> => {
    // Read user's preferred save location from settings
    // DownloadDir is Android-only; fall back to DocumentDir on iOS
    const { downloadDir: dirPref } = getSettings();
    const baseDir = Platform.OS === 'ios'
      ? ReactNativeBlobUtil.fs.dirs.DocumentDir
      : dirPref === 'internal'
        ? ReactNativeBlobUtil.fs.dirs.DocumentDir
        : ReactNativeBlobUtil.fs.dirs.DownloadDir;
    const dir = `${baseDir}/AbdoApp`;
    const dirExists = await ReactNativeBlobUtil.fs.isDir(dir);
    if (!dirExists) await ReactNativeBlobUtil.fs.mkdir(dir);

    // Another flow may have created the row while we were awaiting mkdir.
    const raced = findReusable(key, quality);
    if (raced) return raced;

    const id = `dl_${item.id}_${Date.now()}_${++downloadIdSeq}`;
    const safeName = (item.Title || 'video').replace(/[^\w؀-ۿ\s.-]/g, '').trim().substring(0, 60);
    const destPath = `${dir}/${safeName}_${id}.mp4`;

    const downloadItem: DownloadItem = {
      id,
      contentId: item.id,
      title: item.Title,
      imageUrl: item['Image Source'] || (item as any).Image || (item as any).poster || '',
      videoUrl: mp4Url,
      format: item.Format || '',
      quality,
      progress: 0,
      status: 'downloading',
      timestamp: Date.now(),
      destinationPath: destPath,
      seriesId,
      seriesTitle,
    };

    startingIds.add(id);
    // A pause/delete issued while the row is being prepared must win.
    const gen = opSeq.get(id) || 0;
    try {
      // The row must exist before the modal closes so DownloadsScreen can
      // group it immediately; the task itself starts right after.
      const current = getDownloadState();
      saveDownloadState([downloadItem, ...current]);
      notify();

      await removeFile(destPath); // defensive: no stale bytes on a fresh run
      if (deletedIds.has(id) || (opSeq.get(id) || 0) !== gen) return downloadItem;

      runTask(id, mp4Url, destPath, 0);
    } finally {
      startingIds.delete(id);
    }

    return downloadItem;
  };

  const promise = run().finally(() => startPromises.delete(key));
  startPromises.set(key, promise);
  return promise;
};

// ─── Register a Fasel HLS download (metadata only) ───────────────────────
//
// Saves the item to MMKV with status:'external' so it appears in
// DownloadsScreen with poster + title. The actual intent launch is handled
// by HlsAppChooserModal — this function only manages local state.
//
export const registerFaselDownload = (
  item: ContentItem,
  m3u8Url: string,
  quality = 'auto',
  externalApp = Platform.OS === 'ios' ? 'Outplayer' : '1DM',
  seriesId?: string,
  seriesTitle?: string,
): DownloadItem => {
  const id = `fasel_${item.id}_${Date.now()}`;

  const downloadItem: DownloadItem = {
    id,
    contentId: item.id,
    title: seriesTitle ? `${seriesTitle} - ${item.Title}` : item.Title,
    imageUrl: item['Image Source'] || (item as any).Image || (item as any).poster || '',
    videoUrl: m3u8Url,
    format: 'HLS',
    quality,
    progress: 1,         // indeterminate — external app owns progress
    status: 'external',
    timestamp: Date.now(),
    destinationPath: '', // unknown — external app decides
    externalApp,
    seriesId,
    seriesTitle,
  };

  const current = getDownloadState();
  saveDownloadState([downloadItem, ...current]);
  notify();

  return downloadItem;
};

// ─── Open external downloader app (for "Open in …" button in DownloadsScreen)
export const openHlsApp = async (appName = 'Outplayer', m3u8Url?: string) => {
  if (Platform.OS === 'ios') {
    // Try to open the app directly with the URL if we have it
    if (m3u8Url) {
      const iosSchemeMap: Record<string, (url: string) => string> = {
        'Outplayer': (url) => `outplayer://${url}`,
        'Documents':  (url) => `rdocs://${url}`,
      };
      const makeScheme = iosSchemeMap[appName] ?? iosSchemeMap['Outplayer'];
      const deepLink = makeScheme(m3u8Url);
      const canOpen = await Linking.canOpenURL(deepLink).catch(() => false);
      if (canOpen) {
        await Linking.openURL(deepLink).catch(() => {});
        return;
      }
    }
    // App not installed — send to App Store
    const iosStoreMap: Record<string, string> = {
      'Outplayer': 'https://apps.apple.com/app/outplayer/id1449697545',
      'Documents':  'https://apps.apple.com/app/documents-file-manager-browser/id364901807',
    };
    await Linking.openURL(iosStoreMap[appName] ?? iosStoreMap['Outplayer']).catch(() => {});
    return;
  }
  // Android: intent URI to launch the app directly, fall back to Play Store
  const pkgMap: Record<string, string> = {
    '1DM': 'idm.internet.download.manager',
    'ADM': 'com.dv.adm',
  };
  const pkg = pkgMap[appName] ?? pkgMap['1DM'];
  try {
    await Linking.openURL(`intent://#Intent;package=${pkg};end`);
  } catch {
    try {
      await Linking.openURL(`market://details?id=${pkg}`);
    } catch {
      await Linking.openURL(`https://play.google.com/store/apps/details?id=${pkg}`);
    }
  }
};

// ─── Pause ────────────────────────────────────────────────────────────────
//
// Cancels the native request, keeps the partial file for a later Range resume,
// and records the real on-disk byte count. The task is unregistered before the
// cancel so its rejection callback can never flip the row to "failed".
export const pauseDownload = async (id: string) => {
  if (deletedIds.has(id)) return;

  const entry = blobTasks.get(id);
  const item = getDownloadState().find(d => d.id === id);
  if (!item) return;

  bumpOp(id); // stop any in-flight auto-restart from overriding the pause

  if (!entry) {
    // Nothing running (or still preparing) — make the state consistent. If a
    // launch is mid-preparation, launchTask re-checks opSeq and bails out.
    if (item.status === 'downloading') updateItem(id, {status: 'paused'});
    return;
  }

  blobTasks.delete(id);
  try {
    entry.task.cancel(); // blob-util: cancel rejects with a canceled-fetch error
  } catch {
    /* already settled */
  }
  trackCancel(id, entry.task);
  updateItem(id, {status: 'paused'});

  await awaitPendingCancel(id);
  if (deletedIds.has(id)) return;

  // Flush the true byte count; the last progress tick can lag behind the file.
  const size = await statSize(item.destinationPath);
  if (deletedIds.has(id) || size <= 0) return;
  const total = item.totalBytes || 0;
  const patch: Partial<DownloadItem> = {downloadedBytes: size};
  if (total > 0 && size <= total) {
    patch.progress = Math.max(item.progress || 0, clamp01(size / total));
  }
  updateItem(id, patch);
};

// ─── Resume — continues from where the download was paused ───────────────
// blob-util has no native resume, but most CDNs support HTTP Range requests.
// Resume is always based on the bytes actually present on disk: we send
// `Range: bytes=<size>-` and append the response to the same path. If the
// file is gone we simply restart from zero. If the server answers 200 the
// runner detects it, discards the appended result and restarts from zero.
export const resumeDownload = async (id: string) => {
  const items = getDownloadState();
  const item = items.find(d => d.id === id);
  if (!item || item.status !== 'paused' || deletedIds.has(id)) return;

  const destPath = item.destinationPath || getDestPath(id);
  await awaitPendingCancel(id);
  if (deletedIds.has(id)) return;
  const onDisk = await statSize(destPath);
  if (deletedIds.has(id)) return;

  // Nothing usable left to resume → behave like a fresh start.
  const startOffset = onDisk > 0 ? onDisk : 0;
  const total = item.totalBytes || 0;

  // A file larger than the promised total is a tell-tale sign an earlier
  // resume appended a whole body twice; never present that as "completed".
  if (startOffset > 0 && item.totalBytes && startOffset > item.totalBytes + Math.max(4096, item.totalBytes * 0.001)) {
    await launchTask(
      id,
      item.videoUrl,
      destPath,
      0,
      {status: 'downloading', progress: 0, downloadedBytes: 0, totalBytes: undefined, errorMessage: undefined},
      0,
      0,
    );
    return;
  }

  // If we already hold every byte the server promised, just finalize.
  if (startOffset > 0 && item.totalBytes && startOffset >= item.totalBytes) {
    updateItem(id, {
      status: 'completed',
      progress: 1,
      downloadedBytes: startOffset,
      totalBytes: item.totalBytes,
      localPath: `file://${destPath}`,
      destinationPath: destPath,
      errorMessage: undefined,
    });
    return;
  }

  // Progress/total are measured against the offset already on disk: the row
  // must never show less than what was already fetched before pausing. When
  // the partial file is gone there is nothing to carry over — a fresh run must
  // start from 0 rather than inherit a stale percentage.
  const priorProgress = startOffset > 0
    ? Math.max(Number(item.progress) || 0, total > 0 ? clamp01(startOffset / total) : 0)
    : 0;
  await launchTask(
    id,
    item.videoUrl,
    destPath,
    startOffset,
    {
      status: 'downloading',
      errorMessage: undefined,
      downloadedBytes: startOffset,
      progress: priorProgress,
      ...(total > 0 && startOffset > 0 ? {totalBytes: total} : {totalBytes: undefined}),
    },
    priorProgress,
    startOffset > 0 ? total : 0,
  );
};

// ─── Cancel + delete ──────────────────────────────────────────────────────
export const deleteDownload = async (id: string) => {
  // Tombstone first: every later progress/done/error callback is ignored and
  // the row can never be written back into storage or notify the UI.
  deletedIds.add(id);
  bumpOp(id);
  scheduleDeletedIdCleanup(id);

  const blobEntry = blobTasks.get(id);
  if (blobEntry) {
    blobTasks.delete(id);
    try { blobEntry.task.cancel(); } catch {}
  }
  const bgTask = activeTasks.get(id);
  if (bgTask) {
    activeTasks.delete(id);
    try { bgTask.stop(); } catch {}
  }

  const state = getDownloadState();
  const item = state.find(d => d.id === id);

  // Remove from storage synchronously (relative to other JS work) so parallel
  // group deletes cannot read stale snapshots and resurrect each other.
  if (item) {
    saveDownloadState(state.filter(d => d.id !== id));
    notify();
  }

  // Let the native task release its file handle before unlinking — a pause
  // immediately followed by delete must not leave a half-written file behind.
  if (blobEntry) trackCancel(id, blobEntry.task);
  await awaitPendingCancel(id);

  // Use item.destinationPath (where blob-util actually saved the file) rather
  // than getDestPath(id) which points to the background-downloader location.
  const pathsToDelete = new Set<string>();
  if (item?.destinationPath) pathsToDelete.add(item.destinationPath);
  pathsToDelete.add(getDestPath(id)); // also clean up bg-downloader path if present

  for (const p of pathsToDelete) {
    await removeFile(p);
  }
};

// ─── Retry a failed download ──────────────────────────────────────────────
//
// A retry always discards leftover bytes first, then downloads from zero so
// no byte can be written twice.
export const retryDownload = async (id: string) => {
  const items = getDownloadState();
  const item = items.find(d => d.id === id);
  if (!item || deletedIds.has(id)) return;
  if (item.status !== 'failed' && item.status !== 'paused' && item.status !== 'pending') return;

  const destPath = item.destinationPath || getDestPath(id);

  await launchTask(
    id,
    item.videoUrl,
    destPath,
    0,
    {
      status: 'downloading',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: undefined,
      errorMessage: undefined,
    },
    0,
    0,
  );
};
