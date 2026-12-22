"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./Nav.module.css";

/**
 * `within` marks routes that belong to a link's section without being the
 * linked page itself (e.g. a case study under "My journey"). Only an exact
 * match gets aria-current="page"; section ancestry gets aria-current="true".
 */
const LINKS = [
  { href: "/", label: "My journey", within: (p: string) => p.startsWith("/projects/") },
  { href: "/knowledge", label: "Knowledge", within: () => false },
  {
    href: "/basecamp",
    label: "Basecamp",
    within: (p: string) => p.startsWith("/basecamp/") && p !== "/basecamp/contact",
  },
  { href: "/cv.pdf", label: "CV", external: true },
  { href: "/basecamp/contact", label: "Contact", within: () => false },
] as const;

function current(href: string, within: (p: string) => boolean, pathname: string): "page" | "true" | undefined {
  if (pathname === href) return "page";
  return within(pathname) ? "true" : undefined;
}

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
                <a href={link.href} className={styles.link}>
                  {link.label}
                </a>
              ) : (
                <Link
                  href={link.href}
                  className={styles.link}
                  aria-current={current(link.href, link.within, pathname)}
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
