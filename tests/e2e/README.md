# Player lifecycle tests

The "current track" lifecycle (`src/player/currentSongController.js`, consumed
through `src/hooks/useCurrentSong.js`) is covered at three levels.

## 1. Controller unit tests (no browser)

```bash
node tests/currentSongController.test.mjs
```

Covers URL release ordering on every `playingSongId`/source change, no duplicate
object URLs on repeated renders, stale online responses being dropped, missing
offline tracks and failed online requests both yielding an empty player, and
cleanup on unmount.

## 2. Real IndexedDB hand-off

```bash
node tests/offlineFlow.test.mjs
```

Builds the same Dexie schema the app uses on top of a real IndexedDB
implementation (`fake-indexeddb`), stores two "downloaded" tracks with Blob
audio/cover, and walks through offline play → offline next → source switch to
online (with a held request) → stale response → online failure → back offline.

## 3. Browser end-to-end

```bash
# terminal 1: app with the mock API
VITE_BASE_URL=http://127.0.0.1:5299/api \
VITE_USER_BASE_URL=http://127.0.0.1:5299 \
  npx vite --port 5177 --strictPort

# terminal 2
node tests/e2e/player.e2e.mjs
```

`tests/e2e/player.e2e.mjs` launches the mock API itself, seeds two downloaded
tracks into the app's IndexedDB, instruments `URL.createObjectURL` /
`revokeObjectURL`, and toggles connectivity with Playwright's network emulation
(which actually flips `navigator.onLine`). It asserts:

- every switch (offline → offline, offline ↔ online) releases the previous
  audio + cover addresses *before* the new track loads,
- clicking the same song again creates no extra addresses,
- while an online request is in flight the player shows no cover and no audio,
- a late response for a previously selected song never replaces the current one,
- a failed online request and a deleted/missing offline copy both leave an empty
  player with no audio source,
- progress resets to 0:00 and a paused track does not pause the next one.

The mock API lives in `tests/e2e/mockApiServer.mjs`; `POST /__control`
`{ delay, fail }` controls the response timing/failure and `GET /__requests`
lists the ids the app asked for.
