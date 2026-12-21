import type { ReactNode } from "react";
import styles from "./PageShell.module.css";

/** Paper-state page frame shared by basecamp and case-study routes. */
export function PageShell({
  eyebrow,
  title,
  children,
}: {
  eyebrow?: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <article className={styles.shell}>
      {eyebrow && <p className={`${styles.eyebrow} mono`}>{eyebrow}</p>}
      <h1>{title}</h1>
      {children}
    </article>
  );
}
