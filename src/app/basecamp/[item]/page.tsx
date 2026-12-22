import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageShell } from "@/components/PageShell";
import { BASECAMP_ITEMS, getBasecampItem } from "@/lib/basecamp";

export const dynamicParams = false;

export function generateStaticParams() {
  // /basecamp/contact has its own static route.
  return BASECAMP_ITEMS.filter((i) => i.slug !== "contact").map((i) => ({ item: i.slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/basecamp/[item]">): Promise<Metadata> {
  const { item } = await params;
  return { title: getBasecampItem(item)?.title };
}

export default async function BasecampItemPage({
  params,
}: PageProps<"/basecamp/[item]">) {
  const { item: slug } = await params;
  const item = getBasecampItem(slug);
  if (!item || item.slug === "contact") notFound();

  return (
    <PageShell eyebrow={`Basecamp · ${item.gear}`} title={item.title}>
      <p>Placeholder — this page arrives in phase 6.</p>
    </PageShell>
  );
}
