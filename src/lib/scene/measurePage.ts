/** The page layout, measured from the document. */

import { type RouteLayout, layoutFromBoxes } from "./route";

/** Where every section, its card, and in the walk every card along the
 *  way sit in scroll progress; and the right edge of the cards. */
export function measurePage(walk: boolean): { layout: RouteLayout; cardRight: number } {
  const root = document.documentElement;
  const boxOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { top: r.top + window.scrollY, height: r.height };
  };
  let cardRight = 0;
  const boxes = [...document.querySelectorAll<HTMLElement>("[data-segment]")].map((el) => {
    const card = el.querySelector("[data-card]");
    if (card && el.id === "p1") cardRight = card.getBoundingClientRect().right;
    return { id: el.id, ...boxOf(el), ...(card && { card: boxOf(card) }) };
  });
  const along = (group: "glacier" | "ridge") => (walk ? [...document.querySelectorAll(`[data-way-item="${group}"]`)].map(boxOf) : []);
  return {
    layout: layoutFromBoxes(boxes, window.innerHeight, root.scrollHeight - window.innerHeight, along("glacier"), along("ridge")),
    cardRight: cardRight / window.innerWidth,
  };
}
