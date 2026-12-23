import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PeoplePreview } from "./PeoplePreview";

export const metadata: Metadata = { title: "People preview", robots: { index: false } };

/** Development only: the drawn people from any side. 404 in production. */
export default async function PeoplePreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV === "production") notFound();
  // ?figure=foot&azimuth=30&elevation=10&distance=4&tod=0.08 opens on that view.
  const query = Object.entries(await searchParams).filter((e): e is [string, string] => typeof e[1] === "string");
  return <PeoplePreview initial={Object.fromEntries(query)} />;
}
