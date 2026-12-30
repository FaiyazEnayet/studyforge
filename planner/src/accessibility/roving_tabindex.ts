/**
 * Keyboard roving-tabindex manager for toolbars, lists, and 2D calendar grids.
 */

export type RovingKey =
  | "ArrowRight"
  | "ArrowLeft"
  | "ArrowDown"
  | "ArrowUp"
  | "Home"
  | "End";

export interface RovingFocusState {
  readonly itemCount: number;
  readonly activeIndex: number;
  readonly columns: number;
  readonly wrap: boolean;
}

/**
 * Compute the next active index in response to a navigation keypress.
 */
export function moveRovingFocus(
  state: RovingFocusState,
  key: RovingKey,
): RovingFocusState {
  const n = Math.max(0, state.itemCount);
  if (n === 0) return { ...state, activeIndex: -1 };
  const cur = Math.max(0, Math.min(n - 1, state.activeIndex));
  const cols = Math.max(1, state.columns);

  let next = cur;
  switch (key) {
    case "ArrowRight":
      next = cur + 1;
      if (next >= n) next = state.wrap ? 0 : n - 1;
      break;
    case "ArrowLeft":
      next = cur - 1;
      if (next < 0) next = state.wrap ? n - 1 : 0;
      break;
    case "ArrowDown":
      next = cur + cols;
      if (next >= n) next = state.wrap ? next % cols : Math.min(n - 1, cur);
      break;
    case "ArrowUp":
      next = cur - cols;
      if (next < 0) {
        if (state.wrap) {
          const col = cur % cols;
          next = cur;
          while (next + cols < n) next += cols;
          if (next === cur && col < n) next = Math.min(n - 1, next);
        } else {
          next = cur;
        }
      }
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = n - 1;
      break;
  }
  return { ...state, activeIndex: next };
}

/**
 * Return the `tabIndex` attribute array where only `activeIndex` is 0.
 */
export function computeRovingTabIndices(state: RovingFocusState): readonly number[] {
  return Array.from({ length: Math.max(0, state.itemCount) }, (_, idx) =>
    idx === state.activeIndex ? 0 : -1,
  );
}
