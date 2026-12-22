import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GearPreview } from "./GearPreview";

export const metadata: Metadata = { title: "Gear preview", robots: { index: false } };

/** Development only: every piece of gear with its controls. 404 in production. */
export default async function GearPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const query = await searchParams;
  // ?piece=cam&size=1&width=40 opens on that state.
  const initial = Object.fromEntries(Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string"));
  return <GearPreview initial={initial} />;
}
