"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./Nav.module.css";

const LINKS = [
  { href: "/", label: "Climb", match: (p: string) => p === "/" || p.startsWith("/projects") },
  { href: "/basecamp", label: "Basecamp", match: (p: string) => p.startsWith("/basecamp") && p !== "/basecamp/contact" },
  { href: "/cv.pdf", label: "CV", external: true },
  { href: "/basecamp/contact", label: "Contact", match: (p: string) => p === "/basecamp/contact" },
] as const;

export function Nav() {
  const pathname = usePathname();

  return (
    <header className={styles.header}>
      <nav aria-label="Main" className={styles.nav}>
        <ul className={styles.list}>
          {LINKS.map((link, i) => (
            <li key={link.href} className={styles.item}>
              {i > 0 && (
                <span className={styles.sep} aria-hidden="true">
                  ·
                </span>
              )}
              {"external" in link ? (
                // TODO(phase 2): add public/cv.pdf (no phone number). Until then this 404s.
                <a href={link.href} className={styles.link}>
                  {link.label}
                </a>
              ) : (
                <Link
                  href={link.href}
                  className={styles.link}
                  aria-current={link.match(pathname) ? "page" : undefined}
                >
                  {link.label}
                </Link>
              )}
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
