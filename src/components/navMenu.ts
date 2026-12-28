/**
 * State for the menu. Pure so it can be
 * unit-tested without a DOM; Nav.tsx wires it to events.
 */
export interface MenuState {
  open: boolean;
  /** The pathname the state belongs to; a different one closes the menu. */
  path: string;
}

export type MenuAction =
  | { type: "toggle" }
  | { type: "open" }
  | { type: "close" }
  | { type: "route"; path: string };

export function menuReducer(state: MenuState, action: MenuAction): MenuState {
  switch (action.type) {
    case "toggle":
      return { ...state, open: !state.open };
    case "open":
      return state.open ? state : { ...state, open: true };
    case "close":
      return state.open ? { ...state, open: false } : state;
    case "route":
      return action.path === state.path ? state : { open: false, path: action.path };
  }
}

/** Whether a keydown should close the menu and send focus back to its button. */
export function closesOnKey(open: boolean, key: string): boolean {
  return open && (key === "Escape" || key === "Esc");
}

/** Whether a pointerdown on `target` falls outside the nav and should close it. */
export function closesOnPointer(open: boolean, nav: Node | null, target: Node | null): boolean {
  return open && nav !== null && target !== null && !nav.contains(target);
}
