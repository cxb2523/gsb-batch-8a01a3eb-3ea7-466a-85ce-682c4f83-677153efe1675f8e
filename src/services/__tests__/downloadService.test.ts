/**
 * Behavioural tests for the bulk-download lifecycle: resume semantics,
 * retry, delete races and duplicate starts.
 *
 * Native modules are mocked. blob-util's fetch returns a thenable the test
 * drives manually, so pause/delete can be interleaved with late progress/done
 * callbacks exactly like the native event queue does.
 */

jest.mock('react-native', () => ({
  Platform: {OS: 'android', select: (o: any) => o.android},
  Linking: {openURL: jest.fn(), canOpenURL: jest.fn()},
}));

jest.mock('@kesha-antonov/react-native-background-downloader', () => ({
  download: jest.fn(),
  completeHandler: jest.fn(),
  directories: {documents: '/docs'},
  checkForExistingDownloads: jest.fn(async () => []),
  setConfig: jest.fn(),
}));

// Everything the mock factory needs is created inside it (jest hoists mock
// factories above the module body, so they must not close over `const`s
// declared below).
jest.mock('react-native-blob-util', () => {
  const tasks: any[] = [];
  const makeTask = () => {
    let resolve: any;
    let reject: any;
    const promise: any = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    promise.progress = (_cfg: any, cb: any) => {
      promise._progress = cb;
      return promise;
    };
    promise.stateChange = (cb: any) => {
      promise._state = cb;
      return promise;
    };
    promise.cancel = () => {
      const err: any = new Error('canceled');
      err.name = 'ReactNativeBlobUtilCanceledFetch';
      reject(err);
      return promise;
    };
    promise.resolveWith = (info: any = {}) => resolve({path: () => '/x', respInfo: info});
    promise.failWith = (err: any) => reject(err);
    tasks.push(promise);
    return promise;
  };
  // Backed by a real path→size map so exists/stat/unlink behave coherently.
  const files = new Map<string, number>();
  const fs = {
    dirs: {DocumentDir: '/doc', DownloadDir: '/dl'},
    files,
    isDir: jest.fn(async () => true),
    mkdir: jest.fn(async () => undefined),
    exists: jest.fn(async (p: string) => files.has(p)),
    stat: jest.fn(async (p: string) => ({size: files.get(p) ?? 0})),
    unlink: jest.fn(async (p: string) => {
      files.delete(p);
    }),
  };
  return {
    __esModule: true,
    default: {
      fs,
      config: jest.fn((opts: any) => ({
        fetch: jest.fn((_method: string, _url: string, headers: any) => {
          const t: any = makeTask();
          t._config = opts;
          t._headers = headers;
          return t;
        }),
      })),
    },
    __tasks: tasks,
    __fs: fs,
  };
});

jest.mock('../../storage', () => {
  const store = new Map<string, string>();
  return {
    storage: {
      getString: (k: string) => store.get(k),
      set: (k: string, v: string) => store.set(k, v),
      delete: (k: string) => store.delete(k),
    },
    storageKeys: {DOWNLOADS_LIST: 'downloads_list'},
    getSettings: () => ({downloadDir: 'downloads'}),
    __store: store,
  };
});

jest.mock('../../constants/endpoints', () => ({
  AKWAM_BASE_URL: 'https://akwam.test',
  AKWAM_REFERER: 'https://akwam.test/',
}));

import ReactNativeBlobUtil from 'react-native-blob-util';
import {
  startDownload,
  pauseDownload,
  resumeDownload,
  deleteDownload,
  retryDownload,
  getDownloadState,
  subscribeDownloads,
} from '../downloadService';

const mocked = require('react-native-blob-util');
const mockedStorage = require('../../storage');
const mockTasks: any[] = mocked.__tasks;
const mockFs: any = mocked.__fs;

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise(r => setTimeout(r, 0));
};

const item = (title: string, id = 'series-1') => ({id, Title: title} as any);

const setFile = (p: string, size: number) => {
  mockFs.files.set(p, size);
};

beforeEach(() => {
  mockTasks.length = 0;
  mockedStorage.__store.clear();
  mockFs.files.clear();
  mockFs.exists.mockClear();
  mockFs.stat.mockClear();
  mockFs.unlink.mockClear();
  (ReactNativeBlobUtil.config as jest.Mock).mockClear();
});

describe('startDownload', () => {
  it('creates one row and one task for a repeated episode', async () => {
    const ep = item('Ep 1');
    const a = await startDownload(ep, 'https://cdn/1.mp4', '1080', 'series-1', 'S');
    const b = await startDownload(ep, 'https://cdn/1.mp4', '1080', 'series-1', 'S');
    expect(a.id).toBe(b.id);
    expect(getDownloadState()).toHaveLength(1);
    expect(mockTasks).toHaveLength(1);
  });

  it('does not create two rows when two starts race', async () => {
    const ep = item('Ep 2');
    const [a, b] = await Promise.all([
      startDownload(ep, 'https://cdn/2.mp4', '1080', 'series-1', 'S'),
      startDownload(ep, 'https://cdn/2.mp4', '1080', 'series-1', 'S'),
    ]);
    expect(a.id).toBe(b.id);
    expect(getDownloadState()).toHaveLength(1);
    expect(mockTasks).toHaveLength(1);
  });

  it('resuming by re-tapping a paused episode continues its Range request', async () => {
    const ep = item('Ep 2b');
    const row = await startDownload(ep, 'https://cdn/2b.mp4', '1080', 'series-1', 'S');
    const dest = row.destinationPath!;

    mockTasks[0]._progress(250, 1000);
    setFile(dest, 250);
    await pauseDownload(row.id);
    await flush();

    const again = await startDownload(ep, 'https://cdn/2b.mp4', '1080', 'series-1', 'S');
    await flush();

    expect(again.id).toBe(row.id);
    expect(getDownloadState()).toHaveLength(1);
    expect(mockTasks).toHaveLength(2);
    expect(mockTasks[1]._headers['Range']).toBe('bytes=250-');
  });
});

describe('resume', () => {
  it('issues a Range request from the on-disk size and offsets progress', async () => {
    const ep = item('Ep 3');
    const row = await startDownload(ep, 'https://cdn/3.mp4', '1080', 'series-1', 'S');
    const dest = row.destinationPath!;

    const first = mockTasks[0];
    first._progress(400, 1000);
    setFile(dest, 400);
    await pauseDownload(row.id);
    await flush();

    expect(getDownloadState()[0].status).toBe('paused');
    expect(getDownloadState()[0].downloadedBytes).toBe(400);

    await resumeDownload(row.id);
    await flush();

    const resumed = mockTasks[1];
    expect(resumed._config.overwrite).toBe(false);
    expect(resumed._headers['Range']).toBe('bytes=400-');

    // 206 reports the size of the remainder — progress continues from offset.
    resumed._state({status: 206});
    resumed._progress(100, 600);
    await flush();

    const after = getDownloadState()[0];
    expect(after.downloadedBytes).toBe(500);
    expect(after.totalBytes).toBe(1000);
    expect(after.progress).toBeCloseTo(0.5, 5);
  });

  it('never lets progress move backwards across the resume boundary', async () => {
    const ep = item('Ep 4');
    const row = await startDownload(ep, 'https://cdn/4.mp4', '1080', 'series-1', 'S');
    const dest = row.destinationPath!;

    mockTasks[0]._progress(900, 1000);
    setFile(dest, 900);
    await pauseDownload(row.id);
    await flush();

    await resumeDownload(row.id);
    await flush();
    mockTasks[1]._state({status: 206});
    // First tick after resume may be tiny; the bar must stay at >= 90%.
    mockTasks[1]._progress(1, 100);
    await flush();
    expect(getDownloadState()[0].progress).toBeGreaterThanOrEqual(0.9);
  });

  it('restarts from zero when the partial file was deleted while paused', async () => {
    const ep = item('Ep 4b');
    const row = await startDownload(ep, 'https://cdn/4b.mp4', '1080', 'series-1', 'S');
    const dest = row.destinationPath!;

    mockTasks[0]._progress(600, 1000);
    setFile(dest, 600);
    await pauseDownload(row.id);
    await flush();
    expect(getDownloadState()[0].status).toBe('paused');

    mockFs.files.delete(dest); // user cleared storage / file lost
    await resumeDownload(row.id);
    await flush();

    expect(mockTasks[1]._config.overwrite).toBe(true);
    expect(mockTasks[1]._headers['Range']).toBeUndefined();
    expect(getDownloadState()[0].progress).toBe(0);
    expect(getDownloadState()[0].downloadedBytes).toBe(0);
  });

  it('restarts from zero when the server ignores Range and answers 200', async () => {
    const ep = item('Ep 5');
    const row = await startDownload(ep, 'https://cdn/5.mp4', '1080', 'series-1', 'S');
    const dest = row.destinationPath!;

    mockTasks[0]._progress(300, 1000);
    setFile(dest, 300);
    await pauseDownload(row.id);
    await flush();

    await resumeDownload(row.id);
    await flush();

    const resumed = mockTasks[1];
    resumed._state({status: 200}); // Range ignored
    resumed._progress(300, 1300); // whole body appended
    await new Promise(r => setTimeout(r, 260)); // restartFresh waits on fs settle
    await flush();
    await flush();

    // Appended result is discarded and a fresh zero-offset run is started.
    expect(mockFs.unlink).toHaveBeenCalledWith(dest);
    expect(mockTasks).toHaveLength(3);
    const third = mockTasks[2];
    expect(third._config.overwrite).toBe(true);
    expect(third._headers['Range']).toBeUndefined();
    expect(getDownloadState()[0].status).toBe('downloading');
    expect(getDownloadState()[0].progress).toBe(0);
  });
});

describe('retry', () => {
  it('removes leftover bytes before restarting', async () => {
    const ep = item('Ep 6');
    const row = await startDownload(ep, 'https://cdn/6.mp4', '1080', 'series-1', 'S');
    const dest = row.destinationPath!;

    mockTasks[0]._progress(500, 1000);
    setFile(dest, 500);
    await pauseDownload(row.id);
    await flush();
    expect(getDownloadState()[0].status).toBe('paused');
    expect(mockFs.files.get(dest)).toBe(500);

    mockFs.unlink.mockClear();
    await retryDownload(row.id);
    await flush();

    expect(mockFs.unlink).toHaveBeenCalledWith(dest);
    expect(mockFs.files.has(dest)).toBe(false);
    expect(mockTasks[1]._config.overwrite).toBe(true);
    expect(getDownloadState()[0].progress).toBe(0);
    expect(getDownloadState()[0].downloadedBytes).toBe(0);
  });

  it('retrying a failed download does not duplicate bytes', async () => {
    const ep = item('Ep 6b');
    const row = await startDownload(ep, 'https://cdn/6b.mp4', '1080', 'series-1', 'S');
    const dest = row.destinationPath!;

    setFile(dest, 700);
    mockTasks[0].failWith(new Error('network down'));
    await flush();
    expect(getDownloadState()[0].status).toBe('failed');

    mockFs.unlink.mockClear();
    await retryDownload(row.id);
    await flush();

    expect(mockFs.unlink).toHaveBeenCalledWith(dest);
    expect(mockFs.files.has(dest)).toBe(false);
    expect(mockTasks[1]._config.overwrite).toBe(true);
    expect(mockTasks[1]._headers['Range']).toBeUndefined();
  });
});

describe('delete', () => {
  it('ignores late progress/done callbacks and removes the file', async () => {
    const ep = item('Ep 7');
    const row = await startDownload(ep, 'https://cdn/7.mp4', '1080', 'series-1', 'S');
    const dest = row.destinationPath!;
    setFile(dest, 200);

    const listener = jest.fn();
    const unsub = subscribeDownloads(listener);

    await deleteDownload(row.id);
    listener.mockClear();

    // Native callbacks that were already queued when the user deleted.
    mockTasks[0]._progress(500, 1000);
    mockTasks[0].resolveWith({status: 206});
    await flush();

    expect(getDownloadState()).toHaveLength(0);
    expect(listener).not.toHaveBeenCalled();
    expect(mockFs.unlink).toHaveBeenCalledWith(dest);
    unsub();
  });

  it('pause followed immediately by delete leaves no row and no file', async () => {
    const ep = item('Ep 8');
    const row = await startDownload(ep, 'https://cdn/8.mp4', '1080', 'series-1', 'S');
    const dest = row.destinationPath!;
    setFile(dest, 150);

    await Promise.all([pauseDownload(row.id), deleteDownload(row.id)]);
    await flush();

    expect(getDownloadState()).toHaveLength(0);
    expect(mockFs.unlink).toHaveBeenCalledWith(dest);

    // A queued done callback must not resurrect the row.
    mockTasks[0].resolveWith({status: 206});
    await flush();
    expect(getDownloadState()).toHaveLength(0);
  });

  it('deleting every episode of a group empties the state', async () => {
    const a = await startDownload(item('A', 's2'), 'https://cdn/a.mp4', '1080', 's2', 'S');
    const b = await startDownload(item('B', 's2'), 'https://cdn/b.mp4', '1080', 's2', 'S');
    await Promise.all([deleteDownload(a.id), deleteDownload(b.id)]);
    expect(getDownloadState()).toHaveLength(0);
  });
});
