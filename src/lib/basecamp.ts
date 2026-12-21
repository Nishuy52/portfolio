/** Basecamp gear wall items and their pages (SPEC §7). */
export interface BasecampItem {
  slug: string;
  title: string;
  gear: string;
}

export const BASECAMP_ITEMS: readonly BasecampItem[] = [
  { slug: "skills", title: "Skills", gear: "Rack" },
  { slug: "anchor-lab", title: "Anchor Lab", gear: "Practice board" },
  { slug: "photos", title: "Photos", gear: "Fuji X-T4" },
  { slug: "assessment", title: "Mountain skills assessment", gear: "Ice axe + crampons" },
  { slug: "ski", title: "Learning to ski", gear: "Skis" },
  { slug: "diving", title: "Diving", gear: "Dive mask" },
  { slug: "training", title: "Training", gear: "Hangboard" },
  { slug: "contact", title: "Call base", gear: "Radio" },
  { slug: "clubs", title: "Clubs and communities", gear: "Helmet with stickers" },
];

export function getBasecampItem(slug: string): BasecampItem | undefined {
  return BASECAMP_ITEMS.find((i) => i.slug === slug);
}
