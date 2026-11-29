/**
 * End-to-end check of the player's current-track lifecycle with real local
 * storage:
 *
 *  - a Dexie database backed by an actual IndexedDB implementation
 *    (fake-indexeddb) holds two downloaded tracks,
 *  - the online source is a controllable promise so a slow response can be
 *    made to land after the user has already switched track,
 *  - `URL.createObjectURL` / `revokeObjectURL` are recorded so every address
 *    the player creates is accounted for.
 *
 * Run with: node tests/offlineFlow.test.mjs
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import Dexie from "dexie";
import { createCurrentSongController } from "../src/player/currentSongController.js";

const db = new Dexie("SongsDatabase");
db.version(1).stores({
  songs: "id, url, name, image, duration",
});

const download = (id, name) =>
  db.songs.add({
    id,
    name,
    artists: { primary: [{ name: `artist-${id}` }] },
    duration: 180,
    url: new Blob([`audio-${id}`], { type: "audio/mpeg" }),
    image: new Blob([`cover-${id}`], { type: "image/png" }),
  });

const createHarness = () => {
  const created = [];
  const revoked = [];
  const onlineRequests = [];

  const controller = createCurrentSongController({
    fetchOnlineSong: (songId) =>
      new Promise((resolve, reject) => {
        // Held until the test decides when (and whether) it answers.
        onlineRequests.push({ songId, resolve, reject });
      }),
    createObjectUrl: (blob) => {
      const url = `blob:mock-${created.length}-${blob.size}`;
      created.push(url);
      return url;
    },
    revokeObjectUrl: (url) => revoked.push(url),
  });

  const states = [];
  controller.subscribe((state) => states.push(state));

  return { controller, created, revoked, onlineRequests, states };
};

const flush = async () => {
  // Let promise callbacks (and any Dexie transaction) settle.
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
};

const scenario = async () => {
  await db.songs.clear();
  await download("song-1", "One");
  await download("song-2", "Two");

  const h = createHarness();
  const { controller, created, revoked, onlineRequests } = h;

  // Offline: the library has not answered yet, the player must wait for it.
  controller.setOnline(false);
  controller.setPlayingSongId("song-1");
  assert.equal(controller.getState().song, null);

  controller.setOfflineSongs(await db.songs.toArray());
  let state = controller.getState();
  assert.equal(state.song.name, "One");
  assert.equal(state.source, "offline");
  assert.equal(created.length, 2, "audio + cover address for song 1");
  const songOneUrls = [...created];

  // Offline next track: the previous addresses are released before loading.
  controller.setPlayingSongId("song-2");
  assert.deepEqual(revoked, songOneUrls);
  state = controller.getState();
  assert.equal(state.song.name, "Two");
  assert.equal(created.length, 4);
  const songTwoUrls = created.slice(2, 4);

  // Same track re-rendered / library refreshed: no duplicate addresses.
  controller.setPlayingSongId("song-2");
  controller.setOfflineSongs(await db.songs.toArray());
  assert.equal(created.length, 4);

  // Network returns: same track is re-sourced online, offline URLs released.
  controller.setOnline(true);
  assert.deepEqual(revoked, [...songOneUrls, ...songTwoUrls]);
  assert.equal(controller.getState().song, null);
  assert.equal(onlineRequests.length, 1);

  // User moves on before the online request answers.
  controller.setPlayingSongId("song-1");
  assert.equal(onlineRequests.length, 2);

  // Late answer for the track the user already left: discarded.
  onlineRequests[0].resolve({
    id: "song-2",
    name: "STALE",
    downloadUrl: [{ url: "https://cdn/stale" }],
  });
  await flush();
  assert.notEqual(controller.getState().song?.name, "STALE");

  // The current request answers: online data becomes the current track.
  onlineRequests[1].resolve({
    id: "song-1",
    name: "One (online)",
    downloadUrl: [{ url: "https://cdn/one" }],
    image: [{ url: "https://cdn/one.jpg" }],
  });
  await flush();
  state = controller.getState();
  assert.equal(state.song.name, "One (online)");
  assert.equal(state.source, "online");
  assert.equal(state.pending, false);

  // Online failure keeps the player empty rather than the previous track.
  controller.setPlayingSongId("song-2");
  assert.equal(controller.getState().song, null);
  onlineRequests[2].reject(new Error("network down"));
  await flush();
  assert.equal(controller.getState().song, null);

  // Back offline again: the IndexedDB copy is loaded with fresh addresses.
  const beforeOffline = created.length;
  controller.setOnline(false);
  state = controller.getState();
  assert.equal(state.source, "offline");
  assert.equal(state.song.name, "Two");
  assert.equal(created.length, beforeOffline + 2);

  // Offline track that was never downloaded: empty player, no request.
  const requestsBefore = onlineRequests.length;
  controller.setPlayingSongId("song-missing");
  assert.equal(controller.getState().song, null);
  assert.equal(onlineRequests.length, requestsBefore);

  // Leaving the player releases the last track addresses.
  const currentUrls = created.slice(-2);
  controller.dispose();
  assert.ok(
    currentUrls.every((url) => revoked.includes(url)),
    "last track addresses released on unmount"
  );
};

scenario()
  .then(() => console.log("PASS  offline/online player hand-off (real IndexedDB)"))
  .catch((error) => {
    console.error("FAIL  offline/online player hand-off (real IndexedDB)");
    console.error(error);
    process.exitCode = 1;
  });
