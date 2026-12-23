/**
 * A winding way: across the glacier round its crevasses, and along the ridge
 * between its boulders. The climber follows it and looks a little ahead
 * along it, so the view turns gently before the path does.
 */

import { smoothstep } from "./math";

export interface Way {
  /** How far right of its axis it is, by distance along the axis. */
  x(along: number): number;
  /** Which way the climber looks there, radians left of the axis. */
  turn(along: number): number;
}

export function createWay({ x, ahead, gain, from, to }: { x: (along: number) => number; /** Looks at the way this far on. */ ahead: number; /** Share of the turn the view follows. */ gain: number; /** It winds between these. */ from: number; to: number }): Way {
  return {
    x,
    turn: (s) => -gain * Math.atan2(x(s + ahead) - x(s), ahead) * smoothstep(from, from + 2.2, s) * smoothstep(to, to - 3.5, s),
  };
}
