import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/PageShell";

export const metadata: Metadata = { title: "Still being worked on", robots: { index: false } };

/** Where next.config.ts sends every page that is not finished. */
export default function InProgressPage() {
  return (
    <PageShell eyebrow="Route under construction" title="Still being worked on">
      <p>I haven&apos;t finished this page yet. Check back soon.</p>
      <p>
        <Link href="/">Back to My journey</Link> · <Link href="/basecamp/contact">Contact</Link>
      </p>
    </PageShell>
  );
}
