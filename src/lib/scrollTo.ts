/**
 * One way to move the page from code. Lenis (when it is running) keeps its
 * own idea of where the page is, so it registers itself here and jumps go
 * through it.
 */

type Mover = (y: number, smooth: boolean) => void;

const native: Mover = (y) => window.scrollTo({ top: y, behavior: "instant" });
let mover: Mover = native;

export function registerScroller(next: Mover): () => void {
  mover = next;
  return () => {
    if (mover === next) mover = native;
  };
}

/** Document position of the top of the viewport. */
export function scrollPageTo(y: number, { smooth = false } = {}): void {
  mover(Math.max(0, y), smooth);
}
