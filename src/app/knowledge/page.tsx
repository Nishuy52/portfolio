import type { Metadata } from "next";
import Link from "next/link";
import { MaybeTodo, Mdx } from "@/components/Mdx";
import { Topo } from "@/components/Topo";
import { type KnowledgeSemester, getKnowledge, knowledgeLinkTargets } from "@/lib/content";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "Knowledge",
  description: "Modules Jason Chen has taken, semester by semester, with links to related projects.",
};

function semesterId(s: KnowledgeSemester): string {
  return `${s.year.toLowerCase().replace("/", "-")}-s${s.term}`;
}

export default function KnowledgePage() {
  const { frontmatter: fm, body } = getKnowledge();
  const targets = knowledgeLinkTargets();

  return (
    <article className={styles.page}>
      <header className={styles.header}>
        <Topo seed="case" />
        <div className={styles.headerBody}>
          <p className={styles.back}>
            <Link href="/#base">
              <span aria-hidden="true">← </span>Back to My journey
            </Link>
          </p>
          <p className={`${styles.eyebrow} mono`}>Modules by semester</p>
          <h1>{fm.title}</h1>
          <Mdx source={body} />
          <nav aria-label="Semesters">
            <ol className={`${styles.index} mono`}>
              {fm.semesters.map((s) => (
                <li key={semesterId(s)}>
                  <a href={`#${semesterId(s)}`}>
                    {s.year} S{s.term}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        </div>
      </header>

      <div className={styles.body}>
        {fm.semesters.map((s, i) => {
          const id = semesterId(s);
          const continuing = (fm.semesters[i - 1]?.modules ?? []).filter((m) => m.continues);
          return (
            <section key={id} id={id} aria-labelledby={`${id}-title`} className={styles.semester}>
              <h2 id={`${id}-title`}>
                {s.year} · Semester {s.term}
                <span className={`${styles.where} mono`}>{s.host ? `Exchange · ${s.host}` : "NUS"}</span>
              </h2>
              <ul className={styles.modules}>
                {s.modules.map((m) => (
                  <li key={m.code} className={styles.module}>
                    <h3 className={styles.moduleTitle}>
                      <span className={`${styles.code} mono`}>{m.code}</span> {m.title}
                    </h3>
                    {(m.continues || m.nusEquivalent) && (
                      <p className={`${styles.tags} mono`}>
                        {m.continues && <span>{s.term === 1 ? "Semesters 1–2" : "Continues next semester"}</span>}
                        {m.nusEquivalent && <span>NUS equivalent: {m.nusEquivalent}</span>}
                      </p>
                    )}
                    <p className={styles.takeaway}>
                      <MaybeTodo text={m.takeaway} />
                    </p>
                    {m.related.length > 0 && (
                      <ul className={styles.related} aria-label={`Related to ${m.code}`}>
                        {m.related.map((href) => (
                          <li key={href}>
                            <Link href={href}>
                              {targets.get(href)}
                              <span aria-hidden="true"> →</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
              {continuing.length > 0 && (
                <p className={`${styles.continuing} mono`}>
                  Continuing from Semester {s.term - 1 || 2}:{" "}
                  {continuing.map((m) => `${m.code} ${m.title}`).join(" · ")}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </article>
  );
}
