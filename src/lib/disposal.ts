// Explicit, deterministic teardown for the transient scene helpers (selection
// beam, hover wireframe). R3F normally disposes objects when their component
// unmounts, but these are also created outside JSX, so they get an explicit
// last word — including when one resource throws.

export interface DisposableLike {
  dispose(): void;
}

/** Dispose each item once; returns how many succeeded. Never throws. */
export function disposeAll(items: Iterable<DisposableLike | null | undefined>): number {
  let disposed = 0;
  for (const item of items) {
    if (!item || typeof item.dispose !== "function") continue;
    try {
      item.dispose();
      disposed += 1;
    } catch {
      // one broken resource must not strand the ones after it
    }
  }
  return disposed;
}
