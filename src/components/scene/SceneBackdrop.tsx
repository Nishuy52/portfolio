"use client";

import dynamic from "next/dynamic";
import { usePrefersReducedMotion } from "@/lib/useReducedMotion";
import styles from "./SceneBackdrop.module.css";

const SkyCanvas = dynamic(() => import("./SkyCanvas"), { ssr: false });

/** Fixed full-viewport 3D layer behind the home page. Under reduced motion
 *  the canvas is never mounted; the CSS `--sky` background shows instead. */
export function SceneBackdrop() {
  const reduced = usePrefersReducedMotion();
  return (
    <div className={styles.backdrop} aria-hidden="true">
      {!reduced && <SkyCanvas />}
    </div>
  );
}
