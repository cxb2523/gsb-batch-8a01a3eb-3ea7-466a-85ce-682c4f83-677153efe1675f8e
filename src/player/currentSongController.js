const isBlob = (value) =>
  typeof Blob !== "undefined" && value instanceof Blob;

const emptyState = () => ({ song: null, source: null, pending: false });

/**
 * Owns the lifecycle of the "currently playing" track for both sources.
 *
 * Inputs (pushed through the setters):
 *  - `songId`       the id in `player.playingSongId`
 *  - `online`       whether the online (API) source should be used
 *  - `offlineSongs` the IndexedDB library, or `undefined` while it is loading
 *
 * Invariants:
 *  - every change of (songId, online) releases the previously created object
 *    URLs *before* the new track is loaded;
 *  - the same (source, songId) pair is only loaded once, so repeated renders
 *    never create duplicate addresses;
 *  - a late response for a track the user has already left is dropped;
 *  - a track that cannot be resolved produces an empty state, never the
 *    previous track's audio or cover.
 */
export const createCurrentSongController = ({
  fetchOnlineSong,
  createObjectUrl = (blob) => URL.createObjectURL(blob),
  revokeObjectUrl = (url) => URL.revokeObjectURL(url),
} = {}) => {
  const inputs = { songId: null, online: true, offlineSongs: undefined };
  const listeners = new Set();
  let urls = [];

  let seq = 0;
  let loadedKey = null;
  let pendingKey = null;
  let waitingKey = null;
  let state = emptyState();
  let disposed = false;

  const notify = () => {
    if (disposed) return;
    listeners.forEach((listener) => listener(state));
  };

  const publish = (next) => {
    const previous = state;
    state = next;
    if (
      previous.song === next.song &&
      previous.source === next.source &&
      previous.pending === next.pending
    ) {
      // Nothing observable changed; avoid re-rendering the player for nothing.
      return;
    }
    notify();
  };

  const releaseUrls = () => {
    const released = urls;
    urls = [];
    released.forEach((url) => {
      try {
        revokeObjectUrl(url);
      } catch {
        // revoking a already revoked / invalid URL must never break playback
      }
    });
  };

  // Drops any in-flight request, forgets what was loaded and releases the
  // addresses of the outgoing track. The published state is left untouched so
  // the caller can push the new state (and listeners are still notified).
  const invalidate = () => {
    seq += 1;
    loadedKey = null;
    pendingKey = null;
    waitingKey = null;
    releaseUrls();
  };

  const keyOf = () => {
    if (inputs.songId === null || inputs.songId === undefined) return null;
    return `${inputs.online ? "online" : "offline"}:${inputs.songId}`;
  };

  const loadOnline = (key) => {
    pendingKey = key;
    const requestSeq = seq;
    publish({ song: null, source: "online", pending: true });

    let response;
    try {
      response = Promise.resolve(fetchOnlineSong(inputs.songId));
    } catch {
      response = Promise.resolve(null);
    }

    const settle = (song) => {
      // The user changed track (or source) while this request was in flight:
      // the response belongs to a stale request and must be discarded.
      if (disposed || seq !== requestSeq) return;
      pendingKey = null;
      loadedKey = key;
      publish({ song, source: "online", pending: false });
    };

    response.then(
      (data) =>
        settle(data && typeof data === "object" ? data : null),
      () => settle(null)
    );
  };

  const loadOffline = (key) => {
    if (inputs.offlineSongs === undefined) {
      waitingKey = key;
      publish({ song: null, source: "offline", pending: true });
      return;
    }

    const match = inputs.offlineSongs.find(
      (item) => item && String(item.id) === String(inputs.songId)
    );

    if (!match) {
      // Not downloaded: empty player, no cover/audio carried over. Deliberately
      // not marked as loaded, so a later download of the same song is picked
      // up the next time the library changes.
      publish({ song: null, source: "offline", pending: false });
      return;
    }

    // Downloaded audio/cover are Blobs and need an object URL; tolerate plain
    // string sources too (older records) without creating an address for them.
    const resolveMedia = (value) => {
      if (typeof value === "string") return value;
      if (!isBlob(value)) return null;
      const url = createObjectUrl(value);
      if (url) urls.push(url);
      return url;
    };

    const audioUrl = resolveMedia(match.url);
    const imageUrl = resolveMedia(match.image);

    loadedKey = key;
    publish({
      song: {
        ...match,
        url: audioUrl,
        image: imageUrl ? [{ url: imageUrl }] : undefined,
      },
      source: "offline",
      pending: false,
    });
  };

  const load = () => {
    if (disposed) return;

    const key = keyOf();

    if (key === null) {
      if (state.song === null && state.source === null && urls.length === 0) {
        return;
      }
      invalidate();
      publish(emptyState());
      return;
    }

    // Same track from the same source already loaded / loading: nothing to do
    // (this is what keeps repeated renders from creating duplicate URLs).
    if (key === loadedKey || key === pendingKey || key === waitingKey) {
      return;
    }

    invalidate();

    if (inputs.online) {
      loadOnline(key);
    } else {
      loadOffline(key);
    }
  };

  return {
    getState: () => state,

    subscribe(listener) {
      disposed = false;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    setPlayingSongId(songId) {
      inputs.songId = songId === undefined ? null : songId;
      load();
    },

    setOnline(online) {
      inputs.online = Boolean(online);
      load();
    },

    // Updates both inputs and loads at most once. Used when a new track is
    // requested, so the online/offline decision is taken for the *new* track
    // instead of first re-loading the previous one from the other source.
    sync({ songId = inputs.songId, online = inputs.online } = {}) {
      inputs.songId = songId === undefined ? null : songId;
      inputs.online = Boolean(online);
      load();
    },

    setOfflineSongs(songs) {
      const next = Array.isArray(songs) ? songs : undefined;
      inputs.offlineSongs = next;
      // IndexedDB finally answered: the pending offline lookup can run now.
      if (next !== undefined) waitingKey = null;
      // The library can also change underneath a playing offline track: if the
      // currently displayed offline track was deleted, it must be re-resolved
      // (to the empty state) instead of lingering.
      if (
        !inputs.online &&
        loadedKey?.startsWith("offline:") &&
        !next?.some(
          (item) => item && String(item.id) === String(inputs.songId)
        )
      ) {
        loadedKey = null;
      }
      load();
    },

    dispose() {
      disposed = true;
      invalidate();
      state = emptyState();
      listeners.clear();
    },
  };
};
