import Link from "next/link";
import { Altimeter } from "@/components/Altimeter";
import { SceneBackdrop } from "@/components/scene/SceneBackdrop";
import styles from "./page.module.css";

/** Climb segments in order (SPEC §5). Real content arrives in phase 2. */
const SEGMENTS = [
  { id: "base", label: "Base", title: "About" },
  { id: "p1", label: "P1 · Multi-robot ROS 2 · 2025–26", title: "Pitch 1", href: "/projects/multi-robot-ros2" },
  { id: "p2", label: "P2", title: "Pitch 2" },
  { id: "p3", label: "P3", title: "Pitch 3" },
  { id: "glacier", label: "Glacier crossing", title: "Also built" },
  { id: "p4", label: "P4", title: "Pitch 4" },
  { id: "p5", label: "P5", title: "Pitch 5" },
  { id: "on-lead", label: "On lead", title: "Leadership" },
  { id: "summit", label: "Summit · 5,749 m", title: "Summit" },
] as const;

export default function Home() {
  return (
    <div className={styles.climb} data-tod-home>
      <SceneBackdrop />
      <Altimeter />

      <section id="approach" className={`${styles.segment} ${styles.hero}`} aria-labelledby="approach-title">
        <p className={`${styles.label} mono`}>Approach · 0 m</p>
        <h1 id="approach-title">Jason Chen</h1>
        <p className={styles.headline}>Robotics &amp; embedded engineer</p>
      </section>

      {SEGMENTS.map((seg) => (
        <section key={seg.id} id={seg.id} className={styles.segment} aria-labelledby={`${seg.id}-title`}>
          <div className={styles.panel}>
            <p className={`${styles.label} mono`}>{seg.label}</p>
            <h2 id={`${seg.id}-title`}>{seg.title}</h2>
            <p className={styles.placeholder}>Placeholder — content arrives in phase 2.</p>
            {"href" in seg && (
              <Link href={seg.href}>Read the case study</Link>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
