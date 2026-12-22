"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useReducer, useRef, useSyncExternalStore } from "react";
import styles from "./Nav.module.css";
import { closesOnKey, closesOnPointer, menuReducer } from "./navMenu";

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

/** Label of the section the current page belongs to, shown in the compact bar. */
export function hereLabel(pathname: string): string {
  for (const link of LINKS) {
    if (!("external" in link) && current(link.href, link.within, pathname)) return link.label;
  }
  return LINKS[0].label;
}

const noop = () => () => {};

/**
 * Main navigation. On wide screens it is one row of links. On narrow screens,
 * once hydrated, it collapses to the current section plus a "Menu" disclosure
 * button; without JS the full list stays visible and wraps instead.
 */
export function Nav() {
  const pathname = usePathname() ?? "/";
  const listId = useId();
  const navRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const enhanced = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const [menu, dispatch] = useReducer(menuReducer, { open: false, path: pathname });

  // A route change closes the menu (adjusted during render, not in an effect).
  if (menu.path !== pathname) dispatch({ type: "route", path: pathname });
  const open = menu.open && menu.path === pathname;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (!closesOnKey(true, e.key)) return;
      dispatch({ type: "close" });
      buttonRef.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (closesOnPointer(true, navRef.current, e.target as Node | null)) dispatch({ type: "close" });
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <header className={styles.header}>
      <nav
        ref={navRef}
        aria-label="Main"
        className={styles.nav}
        data-enhanced={enhanced ? "" : undefined}
        data-open={open ? "" : undefined}
      >
        {enhanced && (
          <div className={styles.bar}>
            <span className={styles.here}>{hereLabel(pathname)}</span>
            <button
              ref={buttonRef}
              type="button"
              className={styles.toggle}
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => dispatch({ type: "toggle" })}
            >
              Menu
            </button>
          </div>
        )}
        <ul id={listId} className={styles.list}>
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
