// Browser-level checks for the camera / selection chain, driven by a real
// headless Chrome over CDP. Optional — the unit tests in `npm test` cover the
// same cancellation and cleanup paths without a browser.
//
//   npm install --no-save puppeteer-core     # one-off, not a project dependency
//   npm run dev                              # terminal 1 — the dev build exposes
//                                            #   a read-only window.__cameraProbe
//                                            #   (stripped from production builds)
//   node scripts/browser-verify.mjs          # terminal 2
//
// The script starts its own Chrome against a throwaway profile in the system
// temp dir, so it neither touches nor kills any browser you already have open.
// Set CHROME_PATH if Chrome is not in the default location; BASE_URL to point
// at another port.
//
// Chrome is started directly rather than via puppeteer's launcher: the launcher
// shells out to `taskkill` to clean up, which is unreliable in restricted
// environments. Connecting over CDP also keeps cleanup limited to the single
// process this script spawned.
import puppeteer from "puppeteer-core";
import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
    : "/usr/bin/google-chrome");
const BASE_URL = process.env.BASE_URL || "http://localhost:3210/";
const PORT = Number(process.env.CDP_PORT || 9333);
// keep everything outside the repo: a Chrome profile inside it makes Vite's
// file watcher choke on locked cache files
const WORK = path.join(os.tmpdir(), "blog-city-browser-verify");
const PROFILE = path.join(WORK, "profile");
const OUT = path.join(WORK, "shots") + path.sep;
await rm(WORK, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
// note: do NOT pre-create PROFILE — Chrome treats a freshly-created empty
// --user-data-dir as "default" and refuses to open the debug port.

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--no-first-run",
    "--no-default-browser-check",
    "--no-sandbox",
    "--disable-extensions",
    "--disable-gpu",
    "--disable-crashpad",
    "--disable-breakpad",
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    "--window-size=1280,800",
    "about:blank",
  ],
  { stdio: "ignore" },
);

const waitPort = async (port, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise((res) => {
      const s = net.connect(port, "127.0.0.1");
      s.once("connect", () => { s.destroy(); res(true); });
      s.once("error", () => res(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("chrome debug port never opened");
};

let browser;
try {
  await waitPort(PORT);
  browser = await puppeteer.connect({
    browserURL: `http://127.0.0.1:${PORT}`,
    defaultViewport: { width: 1280, height: 800 },
  });

  const results = [];
  const check = (name, ok, detail = "") => {
    results.push({ name, ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
  };

  async function openPage(reduced = false) {
    const page = await browser.newPage();
    await page.emulateMediaFeatures([
      { name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" },
    ]);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForSelector("canvas");
    await page.waitForFunction(() => (document.querySelector("canvas")?.width ?? 0) > 100);
    // let the city paint a few frames
    await new Promise((r) => setTimeout(r, 600));
    return { page, errors };
  }

  // the dev build exposes a read-only camera probe (see CityScene Rig)
  const installProbe = (page) =>
    page.waitForFunction(() => Boolean(window.__cameraProbe), { timeout: 15000 });

  const cam = (page) => page.evaluate(() => window.__cameraProbe.camera());
  const flying = (page) => page.evaluate(() => window.__cameraProbe.flying());
  const sceneCounts = (page) => page.evaluate(() => window.__cameraProbe.counts());
  const dist = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : Infinity);

  const cursor = (page) => page.evaluate(() => getComputedStyle(document.querySelector("canvas")).cursor);
  const panelOpen = (page) => page.evaluate(() => Boolean(document.querySelector(".panel.is-open")));
  const panelMounted = (page) => page.evaluate(() => Boolean(document.querySelector(".panel")));
  const tooltipShown = (page) => page.evaluate(() => Boolean(document.querySelector(".tooltip")));

  // find on-screen points over towers by watching the pointer cursor
  async function findTowers(page, want = 2) {
    const found = [];
    for (let y = 280; y < 720; y += 16) {
      for (let x = 160; x < 1140; x += 16) {
        await page.mouse.move(x, y);
        if ((await cursor(page)) === "pointer") {
          if (!found.some((p) => Math.hypot(p.x - x, p.y - y) < 130)) found.push({ x, y });
          if (found.length >= want) return found;
        }
      }
    }
    return found;
  }

  // identify the tower under a screen point from the hover tooltip's name
  async function nameUnder(page, x, y) {
    await page.mouse.move(x, y);
    await new Promise((r) => setTimeout(r, 80));
    return page.evaluate(() => document.querySelector(".tooltip b")?.textContent ?? null);
  }

  const screenOf = (page, name) => page.evaluate((n) => window.__cameraProbe.screenOf(n), name);

  // ── 1. rapid selection of two towers → only the last flight runs ──────
  {
    const { page, errors } = await openPage();
    await installProbe(page);
    const towers = await findTowers(page, 2);
    check("hovering a tower sets the pointer cursor", towers.length > 0, `found ${towers.length}`);

    if (towers.length >= 2) {
      const p0 = await cam(page);
      await page.mouse.click(towers[0].x, towers[0].y);
      await new Promise((r) => setTimeout(r, 220)); // mid-flight toward A
      const pA = await cam(page);
      await page.mouse.click(towers[1].x, towers[1].y); // immediately retarget B
      const pB = await cam(page);
      await new Promise((r) => setTimeout(r, 120));
      const pMid = await cam(page);
      await new Promise((r) => setTimeout(r, 1900)); // both flights' duration
      const pEnd = await cam(page);
      await new Promise((r) => setTimeout(r, 300));
      const pEnd2 = await cam(page);

      check("flight moves the camera after the first click", dist(p0, pA) > 5, `Δ=${dist(p0, pA).toFixed(1)}`);
      check("retarget keeps the camera moving (no jump back to origin)", dist(pB, pMid) > 0.5, `Δ=${dist(pB, pMid).toFixed(1)}`);
      check("after both flights the camera is settled (single interpolation)", dist(pEnd, pEnd2) < 0.5, `Δ=${dist(pEnd, pEnd2).toFixed(2)}`);
      // the final look point must be near the last tower: the selected card names it
      check("one card open after retargeting", await panelOpen(page));
      await page.screenshot({ path: OUT + "01-double-select.png" });
    }
    check("no page errors during double-select", errors.length === 0, errors.join("; "));
    await page.close();
  }

  // ── 2. drag takeover freezes the camera where it was grabbed ──────────
  {
    const { page, errors } = await openPage();
    await installProbe(page);
    const towers = await findTowers(page, 1);
    if (towers.length < 1) {
      check("drag takeover", false, "no tower found");
    } else {
      const t = towers[0];
      await page.mouse.click(t.x, t.y);
      await new Promise((r) => setTimeout(r, 250));
      await page.mouse.move(t.x + 6, t.y + 6);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) {
        await page.mouse.move(t.x + 6 - i * 20, t.y + 6 + i * 4);
        await new Promise((r) => setTimeout(r, 16));
      }
      await page.mouse.up();
      const grabbed = await cam(page);
      await new Promise((r) => setTimeout(r, 900));
      const after = await cam(page);
      // the flight had ~1.4s left; if it kept running it would travel far.
      check("drag stops the flight; camera holds near the grab point", dist(grabbed, after) < 260, `drift=${dist(grabbed, after).toFixed(1)}`);
      await page.screenshot({ path: OUT + "02-drag-takeover.png" });
    }
    check("no page errors during drag takeover", errors.length === 0, errors.join("; "));
    await page.close();
  }

  // ── 3. Esc tears the whole chain down ─────────────────────────────────
  {
    const { page, errors } = await openPage();
    await installProbe(page);
    const towers = await findTowers(page, 1);
    if (towers.length < 1) {
      check("Esc teardown", false, "no tower found");
    } else {
      const t = towers[0];
      // sample the baseline with the pointer off every tower, so a hover
      // wireframe that exists now does not mask a leftover later
      await page.mouse.move(4, 796);
      await new Promise((r) => setTimeout(r, 120));
      const baseline = await sceneCounts(page);
      await page.mouse.click(t.x, t.y);
      await new Promise((r) => setTimeout(r, 450));
      check("selecting opens the card", await panelOpen(page));
      await page.keyboard.press("Escape");
      await new Promise((r) => setTimeout(r, 500));
      check("Esc unmounts the card", !(await panelMounted(page)));
      await page.mouse.move(4, 796); // off every tower
      await new Promise((r) => setTimeout(r, 120));
      check("Esc restores the pointer cursor", (await cursor(page)) !== "pointer", `cursor=${await cursor(page)}`);
      check("Esc clears the hover tooltip", !(await tooltipShown(page)));

      const leftovers = await sceneCounts(page);
      check(
        "Esc leaves no selection beam",
        leftovers.beams === baseline.beams,
        `after=${JSON.stringify(leftovers)} baseline=${JSON.stringify(baseline)}`,
      );
      check("Esc leaves no hover wireframe", leftovers.wire === baseline.wire, `after=${JSON.stringify(leftovers)}`);
      check("Esc leaves no selection ring", leftovers.rings === baseline.rings, `after=${JSON.stringify(leftovers)}`);
      await page.screenshot({ path: OUT + "03-esc-teardown.png" });
    }
    check("no page errors during Esc teardown", errors.length === 0, errors.join("; "));
    await page.close();
  }

  // ── 4. reduced motion jumps straight to the tower ────────────────────
  {
    const { page, errors } = await openPage(true);
    await installProbe(page);
    const towers = await findTowers(page, 1);
    if (towers.length < 1) {
      check("reduced motion", false, "no tower found");
    } else {
      const t = towers[0];
      const baseline = await sceneCounts(page);
      const before = await cam(page);
      await page.mouse.click(t.x, t.y);
      await new Promise((r) => setTimeout(r, 90)); // ~1-2 frames
      const after = await cam(page);
      await new Promise((r) => setTimeout(r, 400));
      const later = await cam(page);
      check("reduced motion: camera jumps immediately", dist(before, after) > 100, `Δ=${dist(before, after).toFixed(1)}`);
      check("reduced motion: no tween afterwards", dist(after, later) < 1, `Δ=${dist(after, later).toFixed(2)}`);
      check("reduced motion: card and selection still appear", await panelOpen(page));
      const ring = await sceneCounts(page);
      check(
        "reduced motion: beam + ring present",
        ring.rings === baseline.rings + 1 && ring.beams === baseline.beams + 1,
        `after=${JSON.stringify(ring)} baseline=${JSON.stringify(baseline)}`,
      );
      await page.screenshot({ path: OUT + "04-reduced-motion.png" });
    }
    check("no page errors under reduced motion", errors.length === 0, errors.join("; "));
    await page.close();
  }

  // ── 5. clicking the same tower twice does not restart the flight ─────
  {
    const { page, errors } = await openPage();
    await installProbe(page);
    const towers = await findTowers(page, 1);
    if (towers.length < 1) {
      check("repeat click", false, "no tower found");
    } else {
      const t = towers[0];
      const towerName = await nameUnder(page, t.x, t.y); // read before the camera moves
      await page.mouse.click(t.x, t.y);
      await new Promise((r) => setTimeout(r, 1900));
      const landed = await cam(page);
      await new Promise((r) => setTimeout(r, 700));
      const idle = await cam(page);
      check("landed camera holds still (no idle spin around a tower)", dist(landed, idle) < 1, `Δ=${dist(landed, idle).toFixed(2)}`);
      // the tower moved on screen after the flight; re-project its current spot
      const spot = towerName ? await screenOf(page, towerName) : null;
      const at = spot && spot.visible ? spot : t;
      await page.mouse.click(at.x, at.y);
      await new Promise((r) => setTimeout(r, 150));
      const repeat = await cam(page);
      check("same tower again: no restart, camera stays put", dist(repeat, idle) < 1, `Δ=${dist(repeat, idle).toFixed(2)}`);
    }
    check("no page errors on repeat click", errors.length === 0, errors.join("; "));
    await page.close();
  }

  // ── 6. Esc mid-flight freezes the camera where it is (no jump home) ──
  {
    const { page, errors } = await openPage();
    await installProbe(page);
    const towers = await findTowers(page, 1);
    if (towers.length < 1) {
      check("Esc mid-flight", false, "no tower found");
    } else {
      const t = towers[0];
      const before = await cam(page);
      await page.mouse.click(t.x, t.y);
      await new Promise((r) => setTimeout(r, 320)); // clearly mid-flight
      const wasFlying = await flying(page);
      // measure across Esc inside one JS task so the tween cannot advance in
      // between samples: this is exactly "stops on the current frame"
      const snap = await page.evaluate(() => {
        const before = window.__cameraProbe.camera();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        const after = window.__cameraProbe.camera();
        return { before, after, flying: window.__cameraProbe.flying() };
      });
      await new Promise((r) => setTimeout(r, 1200)); // well past the flight's end
      const after = await cam(page);
      check("Esc cancels the in-flight tween", wasFlying === true && snap.flying === false);
      check("Esc stops the camera on the current frame", dist(snap.before, snap.after) < 0.5, `Δ=${dist(snap.before, snap.after).toFixed(3)}`);
      check("Esc does not jump the camera back to the start", dist(after, before) > 100, `Δstart=${dist(after, before).toFixed(1)}`);
      check("Esc mid-flight leaves the camera where it froze", dist(snap.after, after) < 5, `Δ=${dist(snap.after, after).toFixed(2)}`);
      await page.screenshot({ path: OUT + "05-esc-midflight.png" });
    }
    check("no page errors on Esc mid-flight", errors.length === 0, errors.join("; "));
    await page.close();
  }

  await writeFile(OUT + "results.json", JSON.stringify(results, null, 2));
  console.log(`screenshots: ${OUT}`);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exitCode = failed.length ? 1 : 0;
} finally {
  try {
    await browser?.disconnect();
  } catch {}
  // only the Chrome process we spawned, not every chrome on the machine
  if (!chrome.killed) chrome.kill();
  await new Promise((r) => setTimeout(r, 500));
  await rm(PROFILE, { recursive: true, force: true }).catch(() => {});
}
