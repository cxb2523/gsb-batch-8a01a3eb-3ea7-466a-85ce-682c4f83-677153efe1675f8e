import assert from "node:assert/strict";
import { createCurrentSongController } from "../src/player/currentSongController.js";

const createHarness = () => {
  const created = [];
  const revoked = [];
  const calls = [];
  const resolvers = [];

  const controller = createCurrentSongController({
    fetchOnlineSong: (songId) => {
      calls.push(songId);
      return new Promise((resolve, reject) => {
        resolvers.push({ songId, resolve, reject });
      });
    },
    createObjectUrl: (blob) => {
      const url = `blob:${created.length}`;
      created.push(url);
      return url;
    },
    revokeObjectUrl: (url) => revoked.push(url),
  });

  const states = [];
  controller.subscribe((state) => states.push(state));
  states.push(controller.getState());

  return {
    controller,
    created,
    revoked,
    calls,
    resolvers,
    states,
    timeline: () => ({
      created: [...created],
      revoked: [...revoked],
    }),
  };
};

const blob = (name) => new Blob([name], { type: "application/octet-stream" });
const offlineTrack = (id, name = `song-${id}`) => ({
  id,
  name,
  url: blob(`${name}-audio`),
  image: blob(`${name}-cover`),
  artists: { primary: [] },
});

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("offline switch releases the previous track's audio and cover URLs first", () => {
  const h = createHarness();
  const library = [offlineTrack(1), offlineTrack(2)];
  h.controller.setOnline(false);
  h.controller.setOfflineSongs(library);
  h.controller.setPlayingSongId(1);

  assert.equal(h.created.length, 2, "audio + cover created for song 1");
  assert.deepEqual(h.revoked, [], "nothing released while song 1 plays");
  const firstUrls = [...h.created];
  assert.equal(h.controller.getState().song.id, 1);

  h.controller.setPlayingSongId(2);

  assert.deepEqual(
    h.revoked,
    firstUrls,
    "release happens for both URLs of the previous track"
  );
  assert.equal(h.controller.getState().song.id, 2);
  assert.equal(h.created.length, 4, "audio + cover created for song 2");
  assert.ok(
    !firstUrls.includes(h.controller.getState().song.url),
    "new track uses a new audio address"
  );
});

test("same song re-rendered does not recreate object URLs", () => {
  const h = createHarness();
  h.controller.setOnline(false);
  h.controller.setOfflineSongs([offlineTrack(1)]);
  h.controller.setPlayingSongId(1);
  h.controller.setPlayingSongId(1);
  h.controller.setOfflineSongs([offlineTrack(1)]); // e.g. Dexie emits again
  h.controller.setOnline(false);

  assert.equal(h.created.length, 2, "still only one audio + one cover URL");
  assert.deepEqual(h.revoked, []);
});

test("stale online response is dropped when playingSongId changed", async () => {
  const h = createHarness();
  h.controller.setOnline(true);
  h.controller.setPlayingSongId("a");
  h.controller.setPlayingSongId("b");
  assert.deepEqual(h.calls, ["a", "b"]);

  const [a, b] = h.resolvers;
  b.resolve({ id: "b", name: "B" });
  await Promise.resolve();
  assert.equal(h.controller.getState().song.id, "b");

  a.resolve({ id: "a", name: "A" });
  await Promise.resolve();
  assert.equal(
    h.controller.getState().song.id,
    "b",
    "late response for the previous song must not overwrite"
  );
});

test("offline/online source switch re-loads the same song and releases URLs", async () => {
  const h = createHarness();
  const library = [offlineTrack(7)];
  h.controller.setOfflineSongs(library);
  h.controller.setOnline(false);
  h.controller.setPlayingSongId(7);
  const offlineUrls = [...h.created];
  assert.equal(h.controller.getState().source, "offline");

  h.controller.setOnline(true);
  assert.deepEqual(h.revoked, offlineUrls, "offline URLs released on switch");
  assert.deepEqual(h.calls, [7], "online data requested for the same song");

  h.resolvers[0].resolve({ id: 7, name: "seven", downloadUrl: [{ url: "https://x" }] });
  await Promise.resolve();
  const state = h.controller.getState();
  assert.equal(state.source, "online");
  assert.equal(state.song.downloadUrl[0].url, "https://x");

  // A duplicate render of the same pair must not hit the API again.
  h.controller.setPlayingSongId(7);
  assert.equal(h.calls.length, 1);
  assert.equal(h.created.length, 2, "no extra object URLs for online data");
});

test("missing offline song leaves the player empty and does not fetch", () => {
  const h = createHarness();
  h.controller.setOfflineSongs([offlineTrack(1)]);
  h.controller.setOnline(false);
  h.controller.setPlayingSongId(1);
  const urls = [...h.created];

  h.controller.setPlayingSongId(99);

  assert.deepEqual(h.revoked, urls, "previous track addresses released");
  assert.equal(h.controller.getState().song, null, "no cover/audio inherited");
  assert.equal(h.controller.getState().pending, false);
  assert.deepEqual(h.calls, [], "no online request while offline");
});

test("failed online request never keeps the previous track", async () => {
  const h = createHarness();
  h.controller.setOnline(true);
  h.controller.setPlayingSongId("a");
  h.resolvers[0].resolve({ id: "a", name: "A" });
  await Promise.resolve();
  assert.equal(h.controller.getState().song.id, "a");

  h.controller.setPlayingSongId("b");
  assert.equal(h.controller.getState().song, null, "cleared while loading");
  h.resolvers[1].reject(new Error("network"));
  await Promise.resolve();
  assert.equal(h.controller.getState().song, null);
});

test("offline lookup is answered once IndexedDB provides the library", () => {
  const h = createHarness();
  h.controller.setOnline(false);
  h.controller.setPlayingSongId(3); // library not loaded yet
  assert.equal(h.controller.getState().song, null);
  assert.equal(h.created.length, 0);

  h.controller.setOfflineSongs([offlineTrack(3)]);
  assert.equal(h.controller.getState().song.id, 3);
  assert.equal(h.created.length, 2);
});

test("leaving the player releases the current track's URLs", () => {
  const h = createHarness();
  h.controller.setOnline(false);
  h.controller.setOfflineSongs([offlineTrack(5)]);
  h.controller.setPlayingSongId(5);
  const urls = [...h.created];
  h.controller.dispose();
  assert.deepEqual(h.revoked, urls);
  assert.equal(h.controller.getState().song, null);
});

test("deleting the playing download clears the offline player", () => {
  const h = createHarness();
  h.controller.setOnline(false);
  h.controller.setOfflineSongs([offlineTrack(1), offlineTrack(2)]);
  h.controller.setPlayingSongId(1);
  const urls = [...h.created];

  // The user deletes the downloaded copy while it is the current track.
  h.controller.setOfflineSongs([offlineTrack(2)]);

  assert.deepEqual(h.revoked, urls, "released the deleted track's addresses");
  assert.equal(h.controller.getState().song, null);
  assert.deepEqual(h.calls, []);
});

test("an unrelated download change keeps the offline track intact", () => {
  const h = createHarness();
  h.controller.setOnline(false);
  h.controller.setOfflineSongs([offlineTrack(1)]);
  h.controller.setPlayingSongId(1);
  const urls = [...h.created];

  // A new download arrives; the current track is untouched.
  h.controller.setOfflineSongs([offlineTrack(1), offlineTrack(2)]);

  assert.equal(h.created.length, 2, "no new addresses for the same track");
  assert.deepEqual(h.revoked, []);
  assert.equal(h.controller.getState().song.id, 1);
});

test("paused/progress-free contract: switching tracks publishes a fresh object", () => {
  const h = createHarness();
  h.controller.setOnline(false);
  h.controller.setOfflineSongs([offlineTrack(1), offlineTrack(2)]);
  h.controller.setPlayingSongId(1);
  const firstSong = h.controller.getState().song;
  h.controller.setPlayingSongId(2);
  const secondSong = h.controller.getState().song;

  // A new object identity is what makes the UI's progress/paused effects fire.
  assert.notEqual(firstSong, secondSong);
  assert.equal(firstSong.id, 1);
  assert.equal(secondSong.id, 2);
});

const run = async () => {
  let failed = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`PASS  ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${name}`);
      console.log(error);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  if (failed > 0) process.exitCode = 1;
};

run();
