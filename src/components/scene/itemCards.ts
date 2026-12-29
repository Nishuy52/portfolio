/**
 * The cards along the way in the walk (SPEC §16): "Detours" on the
 * glacier, "On lead" on the ridge. Real page content that the scene places
 * like signs beside the climber's path. Each card is fixed on screen and
 * moved with transforms only; its list item keeps its place in the page, so
 * scroll length, anchors and reading order are the page's own.
 */

import type { StopId } from "@/lib/rigs/contract";
import { type CardGroup, type CardStand, type Journey, type Viewport, cardRightOf, clearForWork, isReadable, itemPlacementAt, standOf, wandAt } from "@/lib/scene/journey";
import { smoothstep } from "@/lib/scene/math";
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
  /** Where the hands may go while a card on the left is read: right of this,
   *  -1..1 across the frame. */
  clearLeftOf(j: Journey, stop: StopId | null, view: Viewport): number | undefined;
  release(): void;
}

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
  /** Up once the sunrise has been looked at, until the first card has gone by. */
  const heading = document.querySelector<HTMLElement>('[data-way-heading="glacier"]');

  // Tabbing to a link on a card that is still far off goes to it. At once: a
  // slow move would still be running when the next Tab leaves the card, and
  // would carry the page away from where the focus then is.
  const onFocus = (e: FocusEvent) => {
    const found = cards.find((c) => c.card.contains(e.target as Node));
    if (!found || found.card.dataset.reading === "true") return;
    const { top, height } = found.item.getBoundingClientRect();
    scrollPageTo(window.scrollY + top + height / 2 - window.innerHeight / 2);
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
    },
    clearLeftOf(j, stop, view) {
      if (j.turn > 0.1) return 2 * cardRightOf(view) - 1;
      const beside = cards.find((c) => c.stand.stop && c.stand.stop.id === stop);
      return beside && beside.stand.side < 0 ? 2 * clearForWork(beside.stand.stop!, view, beside.width)[0] - 1 : undefined;
    },
    place(j, view) {
      if (heading && cards[0]?.group === "glacier") {
        const shown = j.ground === "glacier" ? smoothstep(3.7, 4.7, j.along) * smoothstep(0.45, 0.8, (cards[0].stand.along - j.along) / cards[0].stand.reading) : 0;
        heading.dataset.placed = "";
        heading.style.opacity = shown.toFixed(3);
      }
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
        card.dataset.reading = String(isReadable(at));
        card.style.transform = `translate(-50%, -50%) ${place}`;
        card.style.opacity = at.opacity.toFixed(3);
        card.style.zIndex = String(cards.length - i);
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
