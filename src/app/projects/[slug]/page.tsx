import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MediaGallery } from "@/components/MediaGallery";
import { MaybeTodo, Mdx } from "@/components/Mdx";
import { Topo } from "@/components/Topo";
import { getAllProjects, getProject, getProjectSlugs, pitchLabel } from "@/lib/content";
import styles from "./page.module.css";

export const dynamicParams = false;

export function generateStaticParams() {
  return getProjectSlugs().map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<"/projects/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const project = getProject(slug);
  if (!project) return {};
  return { title: project.frontmatter.title, description: project.frontmatter.summary };
}

export default async function ProjectPage({ params }: PageProps<"/projects/[slug]">) {
  const { slug } = await params;
  const all = getAllProjects();
  const index = all.findIndex((p) => p.frontmatter.slug === slug);
  if (index === -1) notFound();
  const { frontmatter: fm, body } = all[index];
  const prev = all[index - 1]?.frontmatter;
  const next = all[index + 1]?.frontmatter;

  return (
    <article className={styles.page}>
      <header className={styles.header}>
        <Topo seed="case" />
        <div className={styles.headerBody}>
          <p className={styles.back}>
            <Link href={`/#p${fm.pitch}`}>
              <span aria-hidden="true">← </span>Back to My journey, P{fm.pitch}
            </Link>
          </p>
          <p className={`${styles.eyebrow} mono`}>{pitchLabel(fm)}</p>
          <h1>{fm.title}</h1>
          <p className={styles.lead}>{fm.summary}</p>
          <dl className={`${styles.meta} mono`}>
            <div>
              <dt>Pitch</dt>
              <dd>P{fm.pitch}</dd>
            </div>
            <div>
              <dt>Period</dt>
              <dd>{fm.period}</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>
                <MaybeTodo text={fm.role} />
              </dd>
            </div>
            <div>
              <dt>Team</dt>
              <dd>
                <MaybeTodo text={fm.team} />
              </dd>
            </div>
            <div className={styles.metaWide}>
              <dt>Stack</dt>
              <dd>{fm.stack.join(" · ")}</dd>
            </div>
          </dl>
        </div>
      </header>

      <div className={styles.body}>
        <Mdx source={body} />

        <MediaGallery media={fm.media} />

        {fm.repos.length > 0 && (
          <section aria-labelledby="links-title" className={styles.links}>
            <h2 id="links-title">Links</h2>
            <ul>
              {fm.repos.map((r) => (
                <li key={r.url}>
                  <a href={r.url} target="_blank" rel="noopener">
                    {r.name}
                    <span aria-hidden="true"> ↗</span>
                  </a>
                  <span className={`${styles.url} mono`}>{r.url.replace(/^https:\/\//, "")}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <nav aria-label="Pitches" className={styles.pager}>
        {prev ? (
          <Link href={`/projects/${prev.slug}`} className={styles.prev}>
            <span className={`${styles.pagerLabel} mono`}>← P{prev.pitch}</span>
            <span>{prev.title}</span>
          </Link>
        ) : (
          <Link href="/#base" className={styles.prev}>
            <span className={`${styles.pagerLabel} mono`}>← Base</span>
            <span>About</span>
          </Link>
        )}
        {next ? (
          <Link href={`/projects/${next.slug}`} className={styles.next}>
            <span className={`${styles.pagerLabel} mono`}>P{next.pitch} →</span>
            <span>{next.title}</span>
          </Link>
        ) : (
          <Link href="/#still-climbing" className={styles.next}>
            <span className={`${styles.pagerLabel} mono`}>Still climbing →</span>
            <span>Contact and basecamp</span>
          </Link>
        )}
      </nav>
    </article>
  );
}
