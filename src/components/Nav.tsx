"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useReducer, useRef } from "react";
import styles from "./Nav.module.css";
import { closesOnKey, closesOnPointer, menuReducer } from "./navMenu";

/**
 * `within` marks routes that belong to a link's section without being the
 * linked page itself (e.g. a case study under "Projects"). Only an exact
 * match gets aria-current="page"; section ancestry gets aria-current="true".
 */
const LINKS = [
  { href: "/", label: "My journey", within: () => false },
  { href: "/projects", label: "Projects", within: (p: string) => p.startsWith("/projects/") },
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

/**
 * Main navigation: three lines in the top left corner. The links come
 * out beside them when the mouse is over it, and on a tap or a key press (on a
 * phone, in a panel from the left); they go when the mouse or the focus leaves. Without JS the links stay in a row.
 */
export function Nav() {
  const pathname = usePathname() ?? "/";
  const listId = useId();
  const headerRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const hovered = useRef(false);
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

  // In a narrow window the button covers what is read beside it: it goes on the way
  // down the page (Nav.module.css), and is back as soon as the page is moved up.
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 8) return;
      headerRef.current?.toggleAttribute("data-away", y > last && y > 120);
      last = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header ref={headerRef} className={styles.header}>
      <nav
        ref={navRef}
        aria-label="Main"
        className={styles.nav}
        data-open={open ? "" : undefined}
        onPointerEnter={(e) => {
          if (e.pointerType !== "mouse") return;
          hovered.current = true;
          dispatch({ type: "open" });
        }}
        onPointerLeave={() => {
          if (!hovered.current) return;
          hovered.current = false;
          dispatch({ type: "close" });
        }}
        onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && dispatch({ type: "close" })}
      >
        <div className={styles.scrim} onClick={() => dispatch({ type: "close" })} />
        <button
          ref={buttonRef}
          type="button"
          className={styles.toggle}
          aria-label="Menu"
          aria-expanded={open}
          aria-controls={listId}
          // Under a mouse it is open already: a click does not take it away.
          onClick={() => dispatch({ type: hovered.current ? "open" : "toggle" })}
        >
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M2.5 5h15M2.5 10h15M2.5 15h15" />
          </svg>
        </button>
        <ul id={listId} className={styles.list}>
          {LINKS.map((link) => (
            <li key={link.href}>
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
