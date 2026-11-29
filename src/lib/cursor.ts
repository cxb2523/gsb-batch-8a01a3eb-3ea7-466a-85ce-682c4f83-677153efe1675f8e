// The pointer cursor is derived from React state, never written ad-hoc from
// event handlers. That way clearing the hover state (Esc, blank click,
// unmount) is enough to release it.
//
// The class lives on the canvas rather than <body>: `.scene canvas` already
// sets `cursor: grab`, and a descendant's own rule beats an inherited body
// value. Mutating a class also means there is no inline style to leave behind.

export const POINTER_CLASS = "is-pointer";

export interface ClassListLike {
  add(token: string): void;
  remove(token: string): void;
}

export function setPointerCursor(
  target: { classList: ClassListLike } | null | undefined,
  on: boolean,
  className: string = POINTER_CLASS,
): void {
  if (!target) return;
  if (on) target.classList.add(className);
  else target.classList.remove(className);
}
