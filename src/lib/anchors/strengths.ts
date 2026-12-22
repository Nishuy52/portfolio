// Nominal strengths and where each comes from.
//
// These are the marked or standard-minimum strength of the GEAR in a sound
// placement, taking the lowest figure when makers or modes differ. They say
// nothing about the rock or ice: that is what the placement rating is for, and
// anything less than a good placement is credited with nothing at all (see
// creditedKn in analysis.ts). Looked up 2026-12-22.

export type StrengthBasis =
  | "cam"
  | "nut"
  | "hex"
  | "tricam"
  | "ice-screw"
  | "ice-screw-short"
  | "bolt"
  | "v-thread"
  | "horn"
  | "horn-small"
  | "chockstone"
  | "chockstone-small";

export interface StrengthSource {
  note: string;
  /** published = a standard or maker's figure; secondhand = quoted, original not seen; judgement = ours. */
  kind: "published" | "secondhand" | "judgement";
  urls: string[];
}

export const STRENGTH_SOURCES: Record<StrengthBasis, StrengthSource> = {
  cam: {
    kind: "published",
    note: "Black Diamond Camalot C4 by nearest size, using the lower 12 kN its maker lists for the larger sizes where shops print 14.",
    urls: ["https://blackdiamondequipment.com/product/camalot-c4", "https://blackdiamondequipment.com/en_US/product/camalot-c4-2nds", "https://www.bergfreunde.eu/black-diamond-camalot-c4-cam/"],
  },
  nut: {
    kind: "published",
    note: "Black Diamond Stoppers by nearest width: 6 kN for sizes 4 and 5, 10 kN from size 6. DMM Wallnuts are rated higher.",
    urls: ["https://www.rei.com/product/698028", "https://blackdiamondequipment.com/en_GB/product/stoppers"],
  },
  hex: {
    kind: "published",
    note: "Black Diamond Wired Hexentrics, 10 kN. Wild Country Rockcentrics, the shape drawn, are quoted at 14 kN.",
    urls: ["https://blackdiamondequipment.com/en_US/product/wired-hexentrics", "https://www.climbinganchors.com.au/assets/brochures/WCRCDA.pdf"],
  },
  tricam: {
    kind: "published",
    note: "CAMP Tricams by size, using the lowest figure listed for any way of placing them.",
    urls: ["https://www.mountainshop.net/product/camp-tricam-evo-set-25-1-5/", "https://www.campsaver.com/c-a-m-p-dyneema-tricam-set-0-5-2-0.html", "https://www.opticsplanet.com/c-a-m-p-nylon-tricams.html"],
  },
  "ice-screw": {
    kind: "published",
    note: "EN 568 minimum, pulled across the screw: 10 kN, met by screws of 13 cm and longer.",
    urls: ["https://eu.blackdiamondequipment.com/blogs/stories/qc-lab-aluminum-vs-steel-ice-screws-1", "https://www.rei.com/product/251078/blue-ice-aero-lite-ice-screw"],
  },
  "ice-screw-short": {
    kind: "judgement",
    note: "Screws under 13 cm are generally not certified to EN 568, so none of their strength is assumed.",
    urls: ["https://eu.blackdiamondequipment.com/blogs/stories/qc-lab-aluminum-vs-steel-ice-screws-1"],
  },
  bolt: {
    kind: "published",
    note: "EN 959 minimum shown by the UIAA for a rock anchor, 15 kN (UIAA 123 asks for 20). Used for every direction of pull.",
    urls: ["https://www.theuiaa.org/documents/safety-standards/Pictorial_UIAA123%20Rock%20Anchors_2024.pdf"],
  },
  "v-thread": {
    kind: "secondhand",
    note: "Beverly and Attaway's tests are quoted at a mean of 11.6 kN for a horizontal V-thread in good ice, from few samples. Rounded down to 10; the original was not seen.",
    urls: ["https://www.mountainproject.com/forum/message/107944323"],
  },
  horn: {
    kind: "published",
    note: "EN 566 minimum for the sling, 22 kN. The rock itself has no rating: that is judged by the horn's quality and size.",
    urls: ["https://products.papertrail.io/downloads/edelrid/c096e2a_EN_566.pdf", "https://standards.iteh.ai/catalog/standards/cen/2b6d1987-8fa8-42bc-917c-298cd69d68a8/en-566-2017"],
  },
  "horn-small": {
    kind: "judgement",
    note: "A spike under 10 cm across is not trusted to 10 kN however good it looks. No source.",
    urls: [],
  },
  chockstone: {
    kind: "judgement",
    note: "Limited by the cord: four strands of 7 mm at the EN 564 minimum of 9.8 kN, keeping 40% through the knot, rounded down to 15. The stone itself has no rating.",
    urls: ["https://standards.iteh.ai/catalog/standards/cen/39d7ca9a-5067-43d4-8ef8-b647798eabbc/en-564-2023", "https://eu.blackdiamondequipment.com/blogs/stories/qc-lab-strength-testing-of-the-gear-youve-always-wondered-about"],
  },
  "chockstone-small": {
    kind: "judgement",
    note: "A stone under 20 cm in any direction is not trusted to 10 kN. No source.",
    urls: [],
  },
};

export const NOMINAL_KN = {
  hex: 10,
  iceScrew: 10,
  shortIceScrew: 0,
  bolt: 15,
  vThread: 10,
  horn: 22,
  smallHorn: 8,
  chockstone: 15,
  smallChockstone: 8,
} as const;
