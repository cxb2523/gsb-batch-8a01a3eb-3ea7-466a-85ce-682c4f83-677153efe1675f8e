// Cancellation and teardown for the camera / selection chain.
//
// These cover the paths the UI cannot easily prove by eye: a replaced flight
// must not keep advancing, a cancelled flight must freeze on its current frame,
// a stale command must lose to a newer one, reduced motion must land at once,
// and selection/pointer/disposal bookkeeping must fully release.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

async function loadTs(entry) {
  const out = await build({
    entryPoints: [path.join(root, entry)],
    bundle: true,
    format: "esm",
    write: false,
    logLevel: "silent",
  });
  const code = Buffer.from(out.outputFiles[0].text, "utf8").toString("base64");
  return import(`data:text/javascript;base64,${code}`);
}

const { CameraChain, focusShot, vec3 } = await loadTs("src/lib/cameraChain.ts");
const { planSelection, markDrift, commandFor, IDLE_SELECTION } = await loadTs("src/lib/selection.ts");
const { setPointerCursor } = await loadTs("src/lib/cursor.ts");
const { disposeAll } = await loadTs("src/lib/disposal.ts");

const pose = (px, py, pz, lx = 0, ly = 0, lz = 0) => ({
  pos: vec3(px, py, pz),
  look: vec3(lx, ly, lz),
});

const start = pose(0, 0, 0);
const towerA = { x: 60, z: 0, h: 120 };
const towerB = { x: -80, z: 40, h: 90 };

const near = (a, b, eps = 1e-6) =>
  Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps && Math.abs(a.z - b.z) <= eps;

const nearPose = (a, b, eps = 1e-6) => near(a.pos, b.pos, eps) && near(a.look, b.look, eps);

test("focusShot stands outside the tower and looks back at it", () => {
  const shot = focusShot(towerA);
  const d = Math.hypot(shot.pos.x - towerA.x, shot.pos.z - towerA.z);
  assert.ok(d > 0, "camera must not sit inside the tower");
  // on the side facing away from downtown (positive x for a tower at +x)
  assert.ok(shot.pos.x > towerA.x);
  assert.equal(shot.look.x, towerA.x);
  assert.equal(shot.look.z, towerA.z);
});

test("a newer token replaces the flight; the old one never advances again", () => {
  const chain = new CameraChain(0.7);
  assert.equal(chain.start(1, focusShot(towerA), start), true);
  chain.step(0.2);
  const mid = chain.pose();

  // user clicks a second tower mid-flight
  assert.equal(chain.start(2, focusShot(towerB), mid), true);

  // the replaced flight's token is stale: it cannot be re-launched
  const staleStart = chain.start(1, focusShot(towerA), mid);
  assert.equal(staleStart, false);

  // advancing heads to tower B, not A
  for (let i = 0; i < 100; i++) chain.step(1 / 60);
  const end = chain.pose();
  assert.equal(chain.isFlying, false);
  assert.ok(near(end.look, { x: towerB.x, y: Math.max(0, towerB.h + 15), z: towerB.z }, 1e-3));
  assert.ok(!near(end.look, { x: towerA.x, y: Math.max(0, towerA.h + 15), z: towerA.z }, 1e-3));
});

test("the replaced flight resumes from the current frame, not the old origin", () => {
  const chain = new CameraChain(0.7);
  chain.start(1, focusShot(towerA), start);
  for (let i = 0; i < 10; i++) chain.step(1 / 60);
  const live = chain.pose();

  chain.start(2, focusShot(towerB), live);
  // restarting at t=0 must hold the live pose (no snap back to `start`)
  const restarted = chain.pose();
  assert.ok(nearPose(restarted, live));
  assert.ok(!nearPose(restarted, start));
});

test("cancel freezes the camera on the current frame", () => {
  const chain = new CameraChain(0.7);
  chain.start(1, focusShot(towerA), start);
  for (let i = 0; i < 20; i++) chain.step(1 / 60);

  const frozen = chain.cancel();
  assert.equal(chain.isFlying, false);

  // further frame ticks change nothing: the camera stays where it was grabbed
  for (let i = 0; i < 30; i++) {
    const p = chain.step(1 / 60);
    assert.ok(nearPose(p, frozen), "cancelled flight must not move");
  }
  assert.ok(!nearPose(frozen, start), "the frozen pose is mid-flight, not the origin");
});

test("a late cancel cannot freeze a newer flight", () => {
  const chain = new CameraChain(0.7);
  chain.start(1, focusShot(towerA), start);
  chain.step(0.1);
  chain.start(2, focusShot(towerB), chain.pose());
  chain.step(0.1);

  // token 1 is older than the running token 2: refuse
  assert.equal(chain.cancelWith(1), false);
  assert.equal(chain.isFlying, true, "newer flight keeps running");
  // a cancel command always carries a fresh token (App mints one per command)
  assert.equal(chain.cancelWith(3), true);
  assert.equal(chain.isFlying, false);
});

test("reduced motion lands immediately, keeping the token", () => {
  const chain = new CameraChain(0.7);
  assert.equal(chain.start(1, focusShot(towerA), start, true), true);
  assert.equal(chain.isFlying, false);

  const landed = chain.pose();
  const shot = focusShot(towerA);
  assert.ok(near(landed.pos, shot.pos));
  assert.ok(near(landed.look, shot.look));
  assert.equal(chain.currentToken, 1);

  // an immediate start still replaces an older one and rejects a stale token
  assert.equal(chain.start(1, focusShot(towerB), landed, true), false);
  assert.equal(chain.start(2, focusShot(towerB), landed, true), true);
});

test("non-finite or backwards tokens are refused", () => {
  const chain = new CameraChain();
  assert.equal(chain.start(0, focusShot(towerA), start), false);
  assert.equal(chain.start(-5, focusShot(towerA), start), false);
  assert.equal(chain.start(NaN, focusShot(towerA), start), false);
  assert.equal(chain.isFlying, false);
});

test("a non-positive frame delta does not move the flight", () => {
  const chain = new CameraChain(0.7);
  chain.start(1, focusShot(towerA), start);
  const p0 = chain.pose();
  assert.ok(nearPose(chain.step(0), p0));
  assert.ok(nearPose(chain.step(-1), p0));
  assert.ok(nearPose(chain.step(NaN), p0));
});

test("selecting the same tower twice is not a new flight", () => {
  let state = planSelection(IDLE_SELECTION, "a", 1);
  assert.equal(state.mode, "focus");
  assert.equal(state.id, "a");

  // second click on the same tower while it is (or just was) focused
  assert.equal(planSelection(state, "a", 2), null);

  // a different tower is a fresh selection with a fresh token
  const next = planSelection(state, "b", 2);
  assert.equal(next.id, "b");
  assert.equal(next.token, 2);
});

test("after the visitor takes over, clicking the selected tower flies back", () => {
  const focused = planSelection(IDLE_SELECTION, "a", 1);
  const drift = markDrift(focused);
  assert.equal(drift.mode, "drift");
  assert.equal(drift.id, "a");
  assert.equal(drift.token, focused.token, "a takeover must not mint a token");

  const again = planSelection(drift, "a", 2);
  assert.equal(again.mode, "focus");
  assert.equal(again.token, 2);
});

test("clearing the selection always asks the camera to cancel", () => {
  const focused = planSelection(IDLE_SELECTION, "a", 1);
  const cleared = planSelection(focused, null, 2);
  assert.equal(cleared.id, null);
  assert.equal(cleared.mode, "idle");
  assert.deepEqual(commandFor(cleared), { kind: "cancel", token: 2, id: null });
  assert.deepEqual(commandFor(focused), { kind: "focus", token: 1, id: "a" });
});

test("pointer cursor is set and strictly released", () => {
  const classes = new Set();
  const el = { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } };

  setPointerCursor(el, true);
  assert.ok(classes.has("is-pointer"));
  setPointerCursor(el, false);
  assert.equal(classes.size, 0, "releasing removes the class entirely");

  // null-safe: an unmounted canvas must not throw
  assert.doesNotThrow(() => setPointerCursor(null, true));
  assert.doesNotThrow(() => setPointerCursor(undefined, false));
});

test("disposeAll releases every resource, and one failure cannot strand the rest", () => {
  const made = [];
  const resource = () => ({ dispose: () => made.push(1) });
  const ok = [resource(), resource(), resource()];
  assert.equal(disposeAll(ok), 3);
  assert.equal(made.length, 3);

  const broken = {
    dispose() {
      throw new Error("boom");
    },
  };
  const after = resource();
  // skips null/undefined, survives a throw, still reaches the next resource
  assert.equal(disposeAll([null, broken, undefined, after]), 1);
  assert.equal(made.length, 4);
});
