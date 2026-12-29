import Link from "next/link";
import { Email } from "@/components/Email";
import { MaybeTodo, Mdx } from "@/components/Mdx";
import { Topo } from "@/components/Topo";
import { LoadingVeil } from "@/components/scene/LoadingVeil";
import { SceneBackdrop } from "@/components/scene/SceneBackdrop";
import {
  type ContentEntry,
  type ProjectFrontmatter,
  getAbout,
  getAllProjects,
  getAlsoBuilt,
  getApproach,
  getContact,
  getDetours,
  getLead,
  getStillClimbing,
} from "@/lib/content";
import { CARD_SIDE } from "@/lib/scene/journey";
import { isStop } from "@/lib/scene/placements";
import { isUp } from "@/lib/unfinished";
import styles from "./page.module.css";

/**
 * Terrain and the mid-pitch protection piece per pitch (SPEC §5). Exposed as
 * data attributes on each pitch so the gear layer (phases 4–5) can mount
 * into the slots without changing this markup.
 */
const PITCH_GEAR: Record<number, { terrain: string; protection: string }> = {
  1: { terrain: "rock", protection: "nut" },
  2: { terrain: "rock", protection: "cam" },
  3: { terrain: "mixed", protection: "horn" },
  4: { terrain: "mixed", protection: "bolt" },
  5: { terrain: "ice", protection: "ice-screw" },
};

/** Pitches before the glacier crossing; the rest follow it. */
const PITCHES_BEFORE_GLACIER = 3;

/** Smaller projects with a sign on the glacier; all of them are on /projects. */
const GLACIER_SIGNS = 3;

function Pitch({ project }: { project: ContentEntry<ProjectFrontmatter> }) {
  const fm = project.frontmatter;
  const id = `p${fm.pitch}` as "p1" | "p2" | "p3" | "p4" | "p5";
  const gear = PITCH_GEAR[fm.pitch];
  return (
    <section
      id={id}
      className={styles.segment}
      aria-labelledby={`${id}-title`}
      data-segment="pitch"
      data-theme={fm.pitch === 1 ? "night" : "dusk"}
      data-pitch={fm.pitch}
      data-terrain={gear.terrain}
      data-side={CARD_SIDE[id]}
    >
      {/* A sign passed on the way up: the projects start here. */}
      {fm.pitch === 1 && (
        <div className={`${styles.wayHeading} ${styles.signpost}`}>
          <h2>Projects</h2>
        </div>
      )}
      <div className={styles.panel} data-card>
        <Topo seed={id} />
        {/* Gear hooks (phases 4–5): belay anchor at the top of the pitch,
            one protection piece mid-pitch. Empty and aria-hidden for now. */}
        <div className={styles.anchorSlot} data-anchor-slot="belay" data-pitch={fm.pitch} aria-hidden="true" />
        <div
          className={styles.gearSlot}
          data-gear-slot={gear.protection}
          data-pitch={fm.pitch}
          aria-hidden="true"
        />
        <div className={styles.panelBody}>
          <h2 id={`${id}-title`}>{fm.title}</h2>
          <p className={`${styles.date} mono`}>{fm.period}</p>
          <p className={styles.summary}>{fm.summary}</p>
          <dl className={`${styles.meta} mono`}>
            <div>
              <dt>Role</dt>
              <dd>
                <MaybeTodo text={fm.role} />
              </dd>
            </div>
          </dl>
          <ul className={styles.stack} aria-label="Stack">
            {fm.stack.map((s) => (
              <li key={s} className="mono">
                {s}
              </li>
            ))}
          </ul>
          <p className={styles.actions}>
            {isUp(`/projects/${fm.slug}`) && (
              <Link href={`/projects/${fm.slug}`} className={styles.caseLink}>
                Read more<span aria-hidden="true"> →</span>
                <span className="visually-hidden">: {fm.title}</span>
              </Link>
            )}
            {fm.repos.map((r) => (
              <a key={r.url} href={r.url} target="_blank" rel="noopener" className={styles.repoLink}>
                {r.name}
                <span aria-hidden="true"> ↗</span>
              </a>
            ))}
          </p>
        </div>
      </div>
    </section>
  );
}

export default function Home() {
  const approach = getApproach().frontmatter;
  const about = getAbout();
  const projects = getAllProjects();
  const alsoBuilt = getAlsoBuilt().slice(0, GLACIER_SIGNS);
  const detours = getDetours().frontmatter;
  const lead = getLead().frontmatter;
  const ending = getStillClimbing().frontmatter;
  const contact = getContact();

  const before = projects.filter((p) => p.frontmatter.pitch <= PITCHES_BEFORE_GLACIER);
  const after = projects.filter((p) => p.frontmatter.pitch > PITCHES_BEFORE_GLACIER);

  return (
    <div className={styles.climb} data-tod-home>
      <SceneBackdrop />
      <LoadingVeil />

      <section id="approach" className={styles.hero} aria-labelledby="approach-title" data-segment="approach" data-theme="night">
        <div className={styles.heroText}>
          <h1 id="approach-title">{approach.name}</h1>
          <p className={styles.headline}>{approach.headline}</p>
          <p className={styles.sub}>{approach.sub}</p>
          <p className={styles.buttons}>
            <a href="/cv.pdf" className={styles.buttonPrimary} download="Jason-Chen-CV.pdf">
              Download CV
            </a>
            <Link href="/projects" className={styles.buttonSecondary}>
              View projects
            </Link>
            <Link href="/basecamp/contact" className={styles.buttonSecondary}>
              Contact
            </Link>
          </p>
        </div>
      </section>

      {/* The climb itself. The rope layer mounts here (phase 4). */}
      <div className={styles.route} data-rope-track>
        <section id="base" className={styles.segment} aria-labelledby="base-title" data-segment="base" data-theme="night">
          <div className={styles.panel} data-card>
            <Topo seed="base" />
            <div className={styles.ropeSlot} data-rope-slot="base-coil" aria-hidden="true" />
            <div className={styles.panelBody}>
              <h2 id="base-title">{about.frontmatter.title}</h2>
              <Mdx source={about.body} />
              <dl className={styles.skills}>
                <div>
                  <dt className="mono">Skills</dt>
                  <dd>{about.frontmatter.skills.join(" · ")}</dd>
                </div>
                <div>
                  <dt className="mono">Languages</dt>
                  <dd>{about.frontmatter.languages.join(" · ")}</dd>
                </div>
              </dl>
              <p className={`${styles.actions} ${styles.baseActions}`}>
                <Link href="/knowledge" className={styles.caseLink}>
                  All modules by semester<span aria-hidden="true"> →</span>
                </Link>
              </p>
            </div>
          </div>
        </section>

        {before.map((p) => (
          <Pitch key={p.frontmatter.slug} project={p} />
        ))}

        <section id="glacier" className={`${styles.segment} ${styles.glacier}`} aria-labelledby="glacier-title" data-segment="glacier" data-theme="dusk">
          <div className={styles.panel} data-card>
            <Topo seed="glacier" />
            <div className={styles.ropeSlot} data-rope-slot="glacier-team" aria-hidden="true" />
            <div className={styles.panelBody}>
              <div className={styles.wayHeading} data-way-heading="glacier">
                <h2 id="glacier-title">{detours.title}</h2>
                <p className={styles.waySub}>{detours.subtitle}</p>
              </div>
              <ul className={styles.alsoBuilt}>
                {alsoBuilt.map((a) => (
                  <li key={a.slug} id={`also-built-${a.slug}`} className={styles.alsoItem} data-way-item="glacier">
                    <div className={styles.wayCard}>
                      <h3 className={styles.alsoTitle}>
                        {a.link ? (
                          <a href={a.link} target="_blank" rel="noopener">
                            {a.title}
                            <span aria-hidden="true"> ↗</span>
                          </a>
                        ) : (
                          a.title
                        )}
                      </h3>
                      <p className={`${styles.alsoMeta} mono`}>
                        {[a.period, ...a.stack].filter(Boolean).join(" · ")}
                      </p>
                      <p className={styles.alsoLine}>{a.oneLiner}</p>
                    </div>
                  </li>
                ))}
                {/* Where a side trail leaves the way across (lib/scene/glacier.ts);
                    in the walk a signpost that points down it. */}
                <li id="more-projects" className={styles.alsoItem} data-way-item="glacier">
                  <div className={`${styles.wayCard} ${styles.fork}`}>
                    <Link href="/projects#detours">
                      More projects<span aria-hidden="true"> →</span>
                    </Link>
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </section>

        {after.map((p) => (
          <Pitch key={p.frontmatter.slug} project={p} />
        ))}

        <section id="on-lead" className={`${styles.segment} ${styles.ridge}`} aria-labelledby="on-lead-title" data-segment="on-lead" data-theme="paper">
          <div className={styles.panel} data-card>
            <Topo seed="on-lead" />
            <div className={styles.panelBody}>
              <div className={styles.wayHeading}>
                <h2 id="on-lead-title">{lead.title}</h2>
                <p className={styles.waySub}>{lead.subtitle}</p>
              </div>
              <ul className={styles.lead}>
                {lead.entries.map((e, i) => (
                  <li
                    key={`${e.role}-${e.org}`}
                    className={styles.leadItem}
                    data-way-item="ridge"
                    data-stop={isStop(i) ? "" : undefined}
                  >
                    <div className={styles.wayCard}>
                      {[e, ...(e.also ?? [])].map((r) => (
                        <div key={r.org} className={styles.leadEntry}>
                          <h3 className={styles.leadRole}>
                            {r.role}
                            <span className={styles.leadOrg}>, {r.org}</span>
                          </h3>
                          <p className={`${styles.alsoMeta} mono`}>{r.period}</p>
                        </div>
                      ))}
                      {e.detail && <p className={styles.alsoLine}>{e.detail}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section
          id="still-climbing"
          className={styles.segment}
          aria-labelledby="still-climbing-title"
          data-segment="still-climbing"
          data-theme="paper"
        >
          {/* In the walk the card stays while the view pulls out. */}
          <div className={styles.stay}>
            <div className={styles.panel} data-stay>
              <Topo seed="still-climbing" />
              <div className={styles.anchorSlot} data-anchor-slot="last-belay" aria-hidden="true" />
              <div className={styles.panelBody}>
                <h2 id="still-climbing-title">{ending.title}</h2>
                <p className={styles.summary}>{ending.closing}</p>
                <ul className={`${styles.contactLinks} mono`}>
                  <li>
                    <Email user={contact.emailUser} domain={contact.emailDomain} />
                  </li>
                  <li>
                    <a href={contact.linkedin} target="_blank" rel="noopener">
                      LinkedIn<span aria-hidden="true"> ↗</span>
                    </a>
                  </li>
                  <li>
                    <a href={contact.github} target="_blank" rel="noopener">
                      GitHub<span aria-hidden="true"> ↗</span>
                    </a>
                  </li>
                  <li>
                    <a href="/cv.pdf">CV (PDF)</a>
                  </li>
                </ul>
                <p className={styles.actions}>
                  <Link href="/basecamp" className={styles.caseLink}>
                    Enter basecamp<span aria-hidden="true"> →</span>
                  </Link>
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
