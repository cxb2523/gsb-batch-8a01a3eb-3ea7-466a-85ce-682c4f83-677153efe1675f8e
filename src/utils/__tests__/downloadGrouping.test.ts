import {buildEntries, GroupEntry, SingleEntry} from '../downloadGrouping';
import type {DownloadItem} from '../../types';

const dl = (patch: Partial<DownloadItem>): DownloadItem => ({
  id: patch.id ?? 'x',
  contentId: 'series-1',
  title: 'Episode',
  imageUrl: '',
  videoUrl: 'https://cdn/v.mp4',
  format: '',
  quality: '1080',
  progress: 0,
  status: 'downloading',
  timestamp: 1,
  seriesId: 'series-1',
  ...patch,
});

const group = (entries: ReturnType<typeof buildEntries>) =>
  entries.find(e => e.kind === 'group') as GroupEntry | undefined;

describe('buildEntries (series groups)', () => {
  it('counts paused episodes towards progress and overall status', () => {
    const entries = buildEntries([
      dl({id: 'a', title: 'Ep1', status: 'completed', progress: 1}),
      dl({id: 'b', title: 'Ep2', status: 'paused', progress: 0.4}),
    ]);
    const g = group(entries)!;
    expect(g.overallStatus).toBe('paused');
    // (1 + 0.4) / 2 — the paused episode still contributes its bytes.
    expect(g.totalProgress).toBeCloseTo(0.7, 5);
  });

  it('keeps the group progress when an episode is paused mid-download', () => {
    const before = group(buildEntries([
      dl({id: 'a', status: 'completed', progress: 1}),
      dl({id: 'b', status: 'downloading', progress: 0.5}),
    ]))!;
    const after = group(buildEntries([
      dl({id: 'a', status: 'completed', progress: 1}),
      dl({id: 'b', status: 'paused', progress: 0.5}),
    ]))!;
    expect(after.totalProgress).toBeCloseTo(before.totalProgress, 6);
  });

  it('shrinks the group when an episode is deleted and removes it at zero', () => {
    const three = group(buildEntries([
      dl({id: 'a', title: 'A', status: 'completed', progress: 1}),
      dl({id: 'b', title: 'B', status: 'paused', progress: 0.2}),
      dl({id: 'c', title: 'C', status: 'completed', progress: 1}),
    ]))!;
    expect(three.episodes).toHaveLength(3);

    const two = group(buildEntries([
      dl({id: 'a', title: 'A', status: 'completed', progress: 1}),
      dl({id: 'c', title: 'C', status: 'completed', progress: 1}),
    ]))!;
    expect(two.episodes).toHaveLength(2);
    expect(two.totalProgress).toBeCloseTo(1, 6);
    expect(two.overallStatus).toBe('completed');

    expect(buildEntries([])).toHaveLength(0);
  });

  it('reports downloading when any episode is in flight', () => {
    const g = group(buildEntries([
      dl({id: 'a', status: 'paused', progress: 0.3}),
      dl({id: 'b', status: 'downloading', progress: 0.1}),
    ]))!;
    expect(g.overallStatus).toBe('downloading');
  });

  it('treats completed episodes as full progress regardless of stored value', () => {
    const g = group(buildEntries([
      dl({id: 'a', status: 'completed', progress: 0}),
      dl({id: 'b', status: 'completed', progress: 0}),
    ]))!;
    expect(g.totalProgress).toBe(1);
  });

  it('separates singles from groups and sorts newest first', () => {
    const entries = buildEntries([
      dl({id: 's', contentId: 'movie', seriesId: undefined, timestamp: 10}),
      dl({id: 'g1', seriesId: 'ser', timestamp: 20}),
      dl({id: 'g2', seriesId: 'ser', timestamp: 5}),
    ]);
    const single = entries.find(e => e.kind === 'single') as SingleEntry;
    expect(single.item.id).toBe('s');
    expect(entries[0].kind).toBe('group'); // series timestamp 20 > movie 10
  });
});
