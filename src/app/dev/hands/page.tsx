import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HandsPreview } from "./HandsPreview";
import { JourneyPreview } from "./JourneyPreview";

export const metadata: Metadata = { title: "Hands preview", robots: { index: false } };

/** Development only: the gloved hands in every pose and sequence. 404 in production. */
export default async function HandsPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const query = await searchParams;
  // ?mode=task&task=munter&t=0.6 opens on that frame; ?sheet=poses draws all.
  const initial = Object.fromEntries(Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string"));
  // ?journey=1&px=4200 is the whole climb on the real rock.
  if (initial.journey) return <JourneyPreview initial={initial} />;
  return <HandsPreview initial={initial} />;
}
