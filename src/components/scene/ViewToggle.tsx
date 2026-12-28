"use client";

import { useState } from "react";
import type { JourneyView } from "@/lib/scene/viewMode";
import { chooseView } from "@/lib/scene/viewStore";
import styles from "./ViewToggle.module.css";

/** Switches the picture behind the page between climbing the route, seen
 *  through the climber's eyes, and watching them go up it. */
export function ViewToggle({ view }: { view: JourneyView }) {
  const [tip, setTip] = useState(false);
  return (
    <div className={styles.toggle} onKeyDown={(e) => e.key === "Escape" && setTip(false)}>
      <label className={styles.option}>
        <input
          type="checkbox"
          role="switch"
          className={styles.input}
          checked={view === "first-person"}
          onChange={(e) => chooseView(e.target.checked ? "first-person" : "progression")}
        />
        <span className={styles.name}>POV</span>
        <span className={styles.track} aria-hidden="true" />
      </label>
      {/* Also around the tip, so that the pointer can go onto it. */}
      <span className={styles.about} onPointerEnter={() => setTip(true)} onPointerLeave={() => setTip(false)}>
        <button
          type="button"
          className={styles.info}
          aria-label="About POV"
          aria-describedby="pov-tip"
          onFocus={() => setTip(true)}
          onBlur={() => setTip(false)}
          onClick={() => setTip(true)}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="8" cy="4.8" r="0.95" fill="currentColor" />
            <path d="M8 7.3v4.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        <span id="pov-tip" role="tooltip" className={styles.tip} data-open={tip ? "" : undefined}>
          The climb through the climber&rsquo;s eyes. Turn it off if the page runs slowly.
        </span>
      </span>
    </div>
  );
}
