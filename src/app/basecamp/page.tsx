import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/PageShell";
import { BASECAMP_ITEMS } from "@/lib/basecamp";
import { getAllTrips } from "@/lib/content";

export const metadata: Metadata = { title: "Basecamp" };

export default function BasecampPage() {
  const trips = getAllTrips();
  return (
    <PageShell eyebrow="Basecamp" title="The gear wall">
      <p>Placeholder — the isometric gear wall arrives in phase 6. Text links to every item:</p>
      <ul>
        {BASECAMP_ITEMS.map((item) => (
          <li key={item.slug}>
            <Link href={`/basecamp/${item.slug}`}>{item.title}</Link>{" "}
            <span className="mono">({item.gear})</span>
          </li>
        ))}
      </ul>
      <h2>Guidebooks</h2>
      <ul>
        {trips.map((t) => (
          <li key={t.frontmatter.slug}>
            <Link href={`/basecamp/trips/${t.frontmatter.slug}`}>{t.frontmatter.place}</Link>
          </li>
        ))}
      </ul>
    </PageShell>
  );
}
