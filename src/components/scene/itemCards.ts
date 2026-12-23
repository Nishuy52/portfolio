/**
 * The cards along the way in the walk (SPEC §16): "Detours" on the
 * glacier, "On lead" on the ridge. Real page content that the scene places
 * like signs beside the climber's path. Each card is fixed on screen and
 * moved with transforms only; its list item keeps its place in the page, so
 * scroll length, anchors and reading order are the page's own.
 */

import { type CardGroup, type CardStand, type Journey, type Viewport, itemPlacementAt, standOf, wandAt } from "@/lib/scene/journey";
import { scrollPageTo } from "@/lib/scrollTo";
import { wandSpots } from "./FirstPersonGround";

interface ItemCard {
  item: HTMLElement;
  card: HTMLElement;
  group: CardGroup;
  stand: CardStand;
  width: number;
}

export interface ItemCards {
  measure(view: Viewport): void;
  place(j: Journey, view: Viewport): void;
  release(): void;
}

/** Between the heading and the card under it, px. */
const HEADING_GAP = 14;

export function createItemCards(): ItemCards {
  const cards = (["glacier", "ridge"] as const).flatMap((group) =>
    [...document.querySelectorAll<HTMLElement>(`[data-way-item="${group}"]`)].map((item, i, all): ItemCard => ({
      item,
      card: item.firstElementChild as HTMLElement,
      group,
      stand: standOf(group, i, all.length),
      width: 0,
    })),
  );
  const written = new Map<HTMLElement, string>();
  /** Stands over the first card of its group, in line with its left edge. */
  const heading = document.querySelector<HTMLElement>('[data-way-heading="glacier"]');
  const above = { x: 0, y: 0 };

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
      for (const c of cards) {
        c.width = c.card.offsetWidth;
        // On the glacier each has a wand; on the ridge they hang in the air.
        if (c.group === "glacier") wandSpots.push(wandAt(c.stand, view, c.width));
      }
      const first = cards[0]?.card;
      if (!heading || !first) return;
      above.x = (heading.offsetWidth - first.offsetWidth) / 2;
      above.y = -(heading.offsetHeight + first.offsetHeight) / 2 - HEADING_GAP;
    },
    place(j, view) {
      cards.forEach(({ card, group, stand, width }, i) => {
        const at = itemPlacementAt(j, group, stand, view, width);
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
        if (i > 0 || !heading) return;
        heading.dataset.placed = "";
        heading.style.transform = `translate(-50%, -50%) ${at.opacity > 0 ? `translate(${px(at.x + above.x * at.scale)}px, ${px(at.y + above.y * at.scale)}px) scale(${reading ? 1 : at.scale.toFixed(4)})` : "scale(0.2)"}`;
        heading.style.opacity = at.opacity.toFixed(3);
      });
    },
    release() {
      document.removeEventListener("focusin", onFocus);
      wandSpots.length = 0;
      for (const el of [...cards.map((c) => c.card), ...(heading ? [heading] : [])]) {
        delete el.dataset.placed;
        delete el.dataset.reading;
        el.removeAttribute("style");
      }
    },
  };
}
