import Link from "next/link";
import { PageShell } from "@/components/PageShell";

export default function NotFound() {
  return (
    <PageShell eyebrow="404 · Off route" title="Off route">
      <p>This page doesn&apos;t exist. Head back to the climb or to basecamp.</p>
      <p>
        <Link href="/">Back to the climb</Link> · <Link href="/basecamp">Basecamp</Link>
      </p>
    </PageShell>
  );
}
