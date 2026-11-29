// Selection bookkeeping, kept free of React so the "same tower twice" rule can
// be tested directly.
//
// `token` is the id of the camera command this selection produced. It is handed
// to the camera chain, where it is the cancellation key: a newer token
// invalidates every older flight.

export type SelectionMode = "idle" | "focus" | "drift";

export interface SelectionState {
  id: string | null;
  token: number;
  mode: SelectionMode;
}

export const IDLE_SELECTION: SelectionState = Object.freeze({
  id: null,
  token: 0,
  mode: "idle",
});

/**
 * Decide the next selection state.
 *
 * Returns `null` when the request must be ignored: clicking the tower that is
 * currently selected (and whose flight is running or has landed) must not
 * restart its flight. Clearing the selection is always allowed.
 *
 * A `drift` selection is one whose flight the visitor took over by dragging;
 * clicking that same tower again is a deliberate "take me back", so it does
 * start a fresh flight.
 */
export function planSelection(
  prev: SelectionState,
  id: string | null,
  token: number,
): SelectionState | null {
  if (id === null) return { id: null, token, mode: "idle" };
  if (prev.id === id && prev.mode === "focus") return null;
  return { id, token, mode: "focus" };
}

/**
 * The visitor grabbed the camera while flying to `prev.id`. Keep the tower
 * selected (its card stays open) but remember the camera is no longer heading
 * there. The token is untouched, so no camera command is re-issued.
 */
export function markDrift(prev: SelectionState): SelectionState {
  if (prev.mode !== "focus" || prev.id === null) return prev;
  return { ...prev, mode: "drift" };
}

/** Which camera command a selection state asks for. */
export type CameraCommandKind = "focus" | "cancel";

export interface CameraCommandSpec {
  kind: CameraCommandKind;
  token: number;
  id: string | null;
}

export function commandFor(state: SelectionState): CameraCommandSpec {
  return state.mode === "focus"
    ? { kind: "focus", token: state.token, id: state.id }
    : { kind: "cancel", token: state.token, id: null };
}
