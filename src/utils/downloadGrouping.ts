/**
 * downloadGrouping.ts
 *
 * Pure data-shaping for DownloadsScreen: turns the flat DownloadItem list into
 * either single cards or series groups. Kept free of React/RN imports so the
 * grouping rules (paused episodes count towards progress, groups disappear
 * once every episode is deleted, …) can be unit-tested directly.
 */

import type {DownloadItem} from '../types';

/** A standalone single download (movie / single episode) */
export type SingleEntry = {kind: 'single'; item: DownloadItem};

/** A grouped series card — multiple episodes under one series */
export type GroupEntry = {
  kind: 'group';
  seriesId: string;
  seriesTitle: string;
  imageUrl: string;
  episodes: DownloadItem[];
  totalProgress: number;   // 0-1 weighted average
  totalBytes?: number;
  downloadedBytes?: number;
  overallStatus: DownloadItem['status'];
};

export type ListEntry = SingleEntry | GroupEntry;

/** 0–1 progress of one episode; completed/external rows always count as 1. */
export const episodeProgress = (e: DownloadItem) => {
  if (e.status === 'completed' || e.status === 'external') return 1;
  const p = Number(e.progress);
  if (!Number.isFinite(p) || p < 0) return 0;
  return p > 1 ? 1 : p;
};

export const overallStatusOf = (episodes: DownloadItem[]): DownloadItem['status'] => {
  if (episodes.length === 0) return 'completed';
  const statuses = episodes.map(e => e.status);
  if (statuses.some(s => s === 'downloading')) return 'downloading';
  if (statuses.some(s => s === 'paused')) return 'paused';
  if (statuses.some(s => s === 'failed')) return 'failed';
  if (statuses.some(s => s === 'pending')) return 'pending';
  if (statuses.every(s => s === 'external')) return 'external';
  return 'completed';
};

export function buildEntries(downloads: DownloadItem[]): ListEntry[] {
  const groups = new Map<string, DownloadItem[]>();
  const singles: DownloadItem[] = [];

  for (const d of downloads) {
    if (d.seriesId) {
      const arr = groups.get(d.seriesId) || [];
      arr.push(d);
      groups.set(d.seriesId, arr);
    } else {
      singles.push(d);
    }
  }

  const groupEntries: GroupEntry[] = [];
  groups.forEach((eps, seriesId) => {
    const totalBytes = eps.reduce((s, e) => s + (e.totalBytes || 0), 0);
    const downloadedBytes = eps.reduce((s, e) => s + (e.downloadedBytes || 0), 0);
    // Every episode contributes its progress, including paused ones — they
    // keep the bytes they already fetched, so pausing must not shrink the
    // group's overall percentage.
    const totalProgress = eps.reduce((s, e) => s + episodeProgress(e), 0) / eps.length;

    groupEntries.push({
      kind: 'group',
      seriesId,
      seriesTitle: eps[0].seriesTitle || eps[0].title,
      imageUrl: eps[0].imageUrl,
      episodes: eps,
      totalProgress,
      totalBytes: totalBytes || undefined,
      downloadedBytes: downloadedBytes || undefined,
      overallStatus: overallStatusOf(eps),
    });
  });

  const singleEntries: SingleEntry[] = singles.map(item => ({kind: 'single', item}));

  // Sort by newest first (use first episode timestamp for groups)
  const allEntries: ListEntry[] = [...groupEntries, ...singleEntries];
  allEntries.sort((a, b) => {
    const tsA = a.kind === 'single' ? a.item.timestamp : a.episodes[0].timestamp;
    const tsB = b.kind === 'single' ? b.item.timestamp : b.episodes[0].timestamp;
    return tsB - tsA;
  });

  return allEntries;
}
