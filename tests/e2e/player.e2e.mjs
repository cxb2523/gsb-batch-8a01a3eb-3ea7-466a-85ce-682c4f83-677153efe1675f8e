/**
 * End-to-end check of the player's current-track lifecycle, in a real browser:
 *
 *  - the app runs against `tests/e2e/mockApiServer.mjs` (controllable delay and
 *    failure), and downloaded tracks are seeded into the app's IndexedDB,
 *  - `URL.createObjectURL` / `revokeObjectURL` are instrumented so every audio
 *    and cover address the player creates or releases is observable,
 *  - offline/online is simulated with Playwright's network emulation, which is
 *    what flips `navigator.onLine` and dispatches the browser's events.
 *
 * Prerequisites (see tests/e2e/README.md):
 *   VITE_BASE_URL=http://127.0.0.1:5299/api \
 *   VITE_USER_BASE_URL=http://127.0.0.1:5299 \
 *     npx vite --port 5177 --strictPort         # app on :5177
 *   node tests/e2e/player.e2e.mjs
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const APP_URL = process.env.APP_URL || "http://localhost:5177";
const API_URL = process.env.API_URL || "http://127.0.0.1:5299";
const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];

const executablePath = BROWSERS.find((candidate) => existsSync(candidate));
if (!executablePath) throw new Error("No Chrome/Edge executable found");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const api = async (routePath, body) => {
  const response = await fetch(`${API_URL}${routePath}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
};

const startMockApi = () =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["tests/e2e/mockApiServer.mjs"], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const timer = setTimeout(() => reject(new Error("mock api timeout")), 10000);
    child.stdout.on("data", (data) => {
      if (String(data).includes("listening")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.on("error", reject);
  });

const seedDownloads = (page) =>
  page.evaluate(async () => {
    // A short, valid silent WAV so the <audio> element can actually load and
    // report duration/progress when playing a downloaded track.
    const silentWav = (seconds = 10, rate = 8000) => {
      const samples = seconds * rate;
      const bytes = new Uint8Array(44 + samples);
      const view = new DataView(bytes.buffer);
      const ascii = (offset, text) => {
        for (let i = 0; i < text.length; i += 1) {
          bytes[offset + i] = text.charCodeAt(i);
        }
      };
      ascii(0, "RIFF");
      view.setUint32(4, 36 + samples, true);
      ascii(8, "WAVE");
      ascii(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, rate, true);
      view.setUint32(28, rate, true);
      view.setUint16(32, 1, true);
      view.setUint16(34, 8, true);
      ascii(36, "data");
      view.setUint32(40, samples, true);
      bytes.fill(128, 44);
      return new Blob([bytes], { type: "audio/wav" });
    };

    const open = indexedDB.open("SongsDatabase");
    const db = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const put = (row) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("songs", "readwrite");
        tx.objectStore("songs").put(row);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    await put({
      id: "song-1",
      name: "Offline One",
      artists: { primary: [{ name: "Artist A" }] },
      duration: 10,
      url: silentWav(),
      image: new Blob(["cover-1"], { type: "image/png" }),
    });
    await put({
      id: "song-2",
      name: "Offline Two",
      artists: { primary: [{ name: "Artist B" }] },
      duration: 10,
      url: silentWav(),
      image: new Blob(["cover-2"], { type: "image/png" }),
    });
    db.close();
  });

const run = async () => {
  const mock = await startMockApi();
  const profileDir = path.join(
    os.tmpdir(),
    `beatstreet-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
  let context;
  try {
    context = await chromium.launchPersistentContext(profileDir, {
      executablePath,
      headless: true,
      args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
    });
    const page = context.pages()[0] || (await context.newPage());
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));

    await page.addInitScript(() => {
      window.__urlLog = { created: [], revoked: [] };
      const create = URL.createObjectURL.bind(URL);
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = (blob) => {
        const url = create(blob);
        window.__urlLog.created.push(url);
        return url;
      };
      URL.revokeObjectURL = (url) => {
        window.__urlLog.revoked.push(url);
        return revoke(url);
      };
    });

    // Boot once so the app creates its IndexedDB schema, seed two downloads,
    // then load the download page so the library is read with the rows in it.
    await page.goto(`${APP_URL}/`, { waitUntil: "networkidle" });
    await wait(500);
    await seedDownloads(page);
    await page.goto(`${APP_URL}/Downloads`, { waitUntil: "networkidle" });
    await wait(800);

    const urlLog = () => page.evaluate(() => window.__urlLog);
    const requests = async () => (await api("/__requests")).requests;
    const setOffline = async (offline) => {
      await context.setOffline(offline);
      await wait(250);
    };
    const title = async () => {
      const header = page.locator("#song-header h3").first();
      if ((await header.count()) === 0) return null;
      return (await header.textContent())?.trim() || null;
    };
    const coverCount = () => page.locator("#song-image img").count();
    const audioSrc = () =>
      page.evaluate(
        () => document.querySelector("audio")?.getAttribute("src") || null
      );
    const clickRow = async (id) => {
      await page.locator(`[data-id="${id}"]`).first().click();
      await wait(500);
    };

    // --- 1. first offline track -------------------------------------------
    await api("/__reset", {});
    await setOffline(true);
    // The download rows themselves own cover addresses for their thumbnails
    // (and StrictMode mounts/unmounts them), so measure from here on.
    let baseline = await urlLog();
    const createdAtStart = baseline.created.length;
    const revokedAtStart = baseline.revoked.length;
    await clickRow("song-1");
    let log = await urlLog();
    assert.equal(await title(), "Offline One");
    assert.equal(
      log.created.length - createdAtStart,
      2,
      "one audio + one cover address for the first offline track"
    );
    const songOneUrls = log.created.slice(-2);
    assert.deepEqual(
      log.revoked.slice(revokedAtStart),
      [],
      "nothing released while track 1 plays"
    );

    // --- 2. offline switch to the next track ------------------------------
    await clickRow("song-2");
    log = await urlLog();
    assert.equal(await title(), "Offline Two");
    assert.deepEqual(
      log.revoked.slice(revokedAtStart),
      songOneUrls,
      "previous audio and cover released before loading the next track"
    );
    assert.equal(log.created.length - createdAtStart, 4, "exactly one new pair");
    const songTwoUrls = log.created.slice(-2);

    // --- 3. repeat rendering of the same track ----------------------------
    await clickRow("song-2");
    await clickRow("song-2");
    log = await urlLog();
    assert.equal(
      log.created.length - createdAtStart,
      4,
      "same song re-rendered never creates duplicate addresses"
    );

    // --- 3b. progress and pause do not leak across a switch ----------------
    // Seek into the first track and pause it, then switch track: the new track
    // must start at 0:00, be playing, and not inherit the paused state.
    await clickRow("song-1");
    await page.evaluate(() => {
      const audio = document.querySelector("audio");
      audio.currentTime = 5;
      audio.dispatchEvent(new Event("timeupdate"));
    });
    await wait(200);
    await page.locator('button[aria-label="pause"]').first().click();
    await wait(200);
    const pausedState = await page.evaluate(() => ({
      paused: document.querySelector("audio").paused,
      time: document.querySelector("audio").currentTime,
    }));
    assert.equal(pausedState.paused, true, "first track is paused");
    assert.ok(pausedState.time > 1, "first track has progress");

    await clickRow("song-2");
    await wait(600);
    const newTrackState = await page.evaluate(() => {
      const audio = document.querySelector("audio");
      const slider = document.querySelector('[aria-label="time-indicator"]');
      return {
        paused: audio.paused,
        time: audio.currentTime,
        slider: Number(slider?.getAttribute("aria-valuenow")),
        playButtons: document.querySelectorAll('button[aria-label="pause"]')
          .length,
      };
    });
    assert.ok(
      newTrackState.time < 2,
      `new track starts from zero (was ${newTrackState.time})`
    );
    assert.ok(
      newTrackState.slider < 30,
      `progress bar resets (was ${newTrackState.slider}%)`
    );
    assert.equal(newTrackState.paused, false, "new track is not paused");
    assert.ok(
      newTrackState.playButtons >= 1,
      "player shows the pause icon, i.e. the track is playing"
    );

    // --- 4. network returns: same song re-sourced online ------------------
    await api("/__reset", {});
    await api("/__control", { delay: 800 });
    const createdBeforeOnlineSwitch = (await urlLog()).created.slice(
      createdAtStart
    );
    await setOffline(false);
    log = await urlLog();
    assert.deepEqual(
      log.revoked.slice(revokedAtStart),
      createdBeforeOnlineSwitch,
      "offline addresses released when switching source, before loading"
    );
    assert.equal(
      await coverCount(),
      0,
      "no cover carried over while the online request is in flight"
    );
    assert.equal(await audioSrc(), null, "no audio while the request is in flight");
    await wait(1200);
    assert.equal(await title(), "Online Two", "online data becomes current");

    // --- 5. stale response must not overwrite the current track -----------
    await api("/__reset", {});
    await api("/__control", { delay: 900 });
    await clickRow("song-1");
    await wait(100);
    await api("/__control", { delay: 0 });
    await clickRow("song-2");
    await wait(1600);
    assert.equal(
      await title(),
      "Online Two",
      "late response for song-1 must not overwrite song-2"
    );

    // --- 6. failed online request leaves no previous media ----------------
    await api("/__reset", {});
    await api("/__control", { fail: true });
    await clickRow("song-1");
    await wait(700);
    assert.equal(await coverCount(), 0, "failed request shows no cover");
    assert.equal(await audioSrc(), null, "failed request keeps no audio source");

    // --- 7. the downloaded copy disappears while it is playing ------------
    // Deleting the download of the current track must leave an empty player:
    // no cover, no audio and no request for something that is not there.
    await api("/__reset", {});
    await api("/__control", {});
    await setOffline(true);
    await clickRow("song-2");
    assert.equal(await title(), "Offline Two");
    const requestsBeforeDelete = (await requests()).length;

    const songTwoRow = page.locator('[data-id="song-2"]').first();
    await songTwoRow
      .locator("xpath=..")
      .locator('svg[data-testid="ClearIcon"]')
      .click();
    await wait(600);

    assert.equal(
      await coverCount(),
      0,
      "deleted offline track shows no cover"
    );
    assert.equal(
      await audioSrc(),
      null,
      "deleted offline track has no audio source"
    );
    assert.equal(await title(), null, "deleted offline track is not displayed");
    assert.equal(
      (await requests()).length,
      requestsBeforeDelete,
      "no requests while offline"
    );

    // --- 8. a remaining downloaded track still plays offline --------------
    await clickRow("song-1");
    assert.equal(await title(), "Offline One");

    // --- 9. back online again, then finally offline -----------------------
    await api("/__reset", {});
    await api("/__control", {});
    await setOffline(false);
    await wait(900);
    assert.equal(await title(), "Online One", "same song re-sourced online");
    await setOffline(true);
    await wait(300);
    assert.equal(await title(), "Offline One", "and back to its offline copy");

    assert.deepEqual(pageErrors, [], "no runtime errors");

    console.log("PASS  player end-to-end (browser + IndexedDB + mock API)");
  } finally {
    if (context) await context.close().catch(() => {});
    mock.kill();
    await wait(300);
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
};

run().catch((error) => {
  console.error("FAIL  player end-to-end");
  console.error(error);
  process.exitCode = 1;
});
