import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RigPreview } from "./RigPreview";

export const metadata: Metadata = { title: "Rig preview", robots: { index: false } };

/** Development only: each stop of the journey, on its own rock. 404 in production. */
export default async function RigPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const query = await searchParams;
  // ?stop=p1-belay&progress=0.5 opens on that state.
  const initial = Object.fromEntries(Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string"));
  return <RigPreview initial={initial} />;
}
