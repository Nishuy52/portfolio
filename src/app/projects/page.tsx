import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/PageShell";
import { getAllProjects, getAlsoBuilt, getDetours } from "@/lib/content";
import { isUp } from "@/lib/unfinished";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "Projects",
  description: "Robotics, embedded and software projects by Jason Chen.",
};

interface Entry {
  id: string;
  title: string;
  period?: string;
  role?: string;
  text: string;
  stack: string[];
  page?: string;
  links: { name: string; url: string }[];
}

function Group({ id, title, subtitle, entries }: { id: string; title: string; subtitle?: string; entries: Entry[] }) {
  return (
    <section id={id} className={styles.group} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
      <ul className={styles.list}>
        {entries.map((e) => (
          <li key={e.id} id={e.id} className={styles.entry}>
            <h3>{e.title}</h3>
            {(e.period || e.role) && <p className={`${styles.meta} mono`}>{[e.period, e.role].filter(Boolean).join(" · ")}</p>}
            <p>{e.text}</p>
            <p className={`${styles.meta} mono`}>{e.stack.join(" · ")}</p>
            {(e.page || e.links.length > 0) && (
              <p className={styles.links}>
                {e.page && (
                  <Link href={e.page}>
                    Read more<span aria-hidden="true"> →</span>
                    <span className="visually-hidden">: {e.title}</span>
                  </Link>
                )}
                {e.links.map((l) => (
                  <a key={l.url} href={l.url} target="_blank" rel="noopener">
                    {l.name}
                    <span aria-hidden="true"> ↗</span>
                  </a>
                ))}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Every project in one list; the climb shows only some of the smaller ones. */
export default function ProjectsPage() {
  const detours = getDetours().frontmatter;
  const robotics = getAllProjects().map(({ frontmatter: p }): Entry => {
    const page = `/projects/${p.slug}`;
    return { id: p.slug, title: p.title, period: p.period, role: p.role, text: p.summary, stack: p.stack, page: isUp(page) ? page : undefined, links: p.repos };
  });
  const others = getAlsoBuilt().map(
    (a): Entry => ({
      id: `also-built-${a.slug}`,
      title: a.title,
      period: a.period,
      text: a.oneLiner,
      stack: a.stack,
      links: a.link ? [{ name: a.link.split("/").at(a.link.endsWith("/tp") ? -2 : -1)!, url: a.link }] : [],
    }),
  );
  return (
    <PageShell title="Projects">
      <Group id="robotics" title="Robotics" entries={robotics} />
      <Group id="detours" title={detours.title} subtitle={detours.subtitle} entries={others} />
    </PageShell>
  );
}
