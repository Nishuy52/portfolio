"use client";

import { useEffect, useRef } from "react";
import { getTimeOfDay, subscribeTimeOfDay } from "@/lib/timeOfDay";
import styles from "./Altimeter.module.css";

export const SUMMIT_M = 5749;

const fmt = new Intl.NumberFormat("en-GB");

/**
 * Fixed altimeter readout, 0 m at the approach to 5,749 m at the summit.
 * Purely decorative (aria-hidden): the same progress is conveyed by the
 * section headings. Updates the text node directly, no React re-renders.
 */
export function Altimeter() {
  const valueRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const render = (tod: number) => {
      if (valueRef.current) {
        valueRef.current.textContent = `${fmt.format(Math.round(tod * SUMMIT_M))} m`;
      }
    };
    render(getTimeOfDay());
    return subscribeTimeOfDay(render);
  }, []);

  return (
    <div className={styles.altimeter} aria-hidden="true">
      <span className={styles.label}>Tserko Peak · {fmt.format(SUMMIT_M)} m</span>
      <span ref={valueRef} className={styles.value}>
        0 m
      </span>
    </div>
  );
}
