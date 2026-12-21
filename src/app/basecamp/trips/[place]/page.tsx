import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Mdx } from "@/components/Mdx";
import { PageShell } from "@/components/PageShell";
import { getAllTrips, getTrip } from "@/lib/content";

export const dynamicParams = false;

export function generateStaticParams() {
  return getAllTrips().map((t) => ({ place: t.frontmatter.slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/basecamp/trips/[place]">): Promise<Metadata> {
  const { place } = await params;
  return { title: getTrip(place)?.frontmatter.place };
}

export default async function TripPage({
  params,
}: PageProps<"/basecamp/trips/[place]">) {
  const { place } = await params;
  const trip = getTrip(place);
  if (!trip) notFound();
  const { frontmatter: fm, body } = trip;

  return (
    <PageShell eyebrow={`Guidebook · ${fm.dates}`} title={fm.place}>
      <Mdx source={body} />
    </PageShell>
  );
}
