/**
 * The "Also built" cards in the walk (SPEC §16): real page content that the
 * scene places like signs along the glacier track. Each card is fixed on
 * screen and moved with transforms only; its list item keeps its place in
 * the page, so scroll length, anchors and reading order are the page's own.
 */

import { type Journey, type Viewport, itemPlacementAt, wandAt } from "@/lib/scene/journey";
import { scrollPageTo } from "@/lib/scrollTo";
import { wandSpots } from "./FirstPersonGround";

interface ItemCard {
  item: HTMLElement;
  card: HTMLElement;
  width: number;
}

export interface ItemCards {
  measure(view: Viewport): void;
  place(j: Journey, view: Viewport): void;
  release(): void;
}

export function createItemCards(): ItemCards {
  const cards = [...document.querySelectorAll<HTMLElement>("[data-also-item]")].map((item): ItemCard => ({
    item,
    card: item.firstElementChild as HTMLElement,
    width: 0,
  }));
  const written = new Map<HTMLElement, string>();

  // Tabbing to a link on a card that is still far off walks up to it.
  const onFocus = (e: FocusEvent) => {
    const found = cards.find((c) => c.card.contains(e.target as Node));
    if (!found || found.card.dataset.reading === "true") return;
    const { top, height } = found.item.getBoundingClientRect();
    scrollPageTo(window.scrollY + top + height / 2 - window.innerHeight / 2, { smooth: true });
  };
  document.addEventListener("focusin", onFocus);

  return {
    measure(view) {
      wandSpots.length = 0;
      cards.forEach((c, i) => {
        c.width = c.card.offsetWidth;
        wandSpots.push(wandAt(i, cards.length, view, c.width));
      });
    },
    place(j, view) {
      cards.forEach(({ card, width }, i) => {
        const at = itemPlacementAt(j, i, cards.length, view, width);
        const reading = Math.abs(at.scale - 1) < 0.001;
        // Whole pixels at reading size, or the text goes soft.
        const px = (v: number) => (reading ? Math.round(v) : v.toFixed(2));
        const place = at.opacity > 0 ? `translate(${px(at.x)}px, ${px(at.y)}px) scale(${reading ? 1 : at.scale.toFixed(4)})` : "scale(0.2)";
        const key = `${place}|${at.opacity.toFixed(3)}`;
        if (written.get(card) === key) return;
        written.set(card, key);
        card.dataset.placed = "";
        card.dataset.reading = String(at.scale > 0.9 && at.scale < 1.1);
        card.style.transform = `translate(-50%, -50%) ${place}`;
        card.style.opacity = at.opacity.toFixed(3);
        card.style.zIndex = String(cards.length - i);
      });
    },
    release() {
      document.removeEventListener("focusin", onFocus);
      wandSpots.length = 0;
      for (const { card } of cards) {
        delete card.dataset.placed;
        delete card.dataset.reading;
        card.removeAttribute("style");
      }
    },
  };
}
