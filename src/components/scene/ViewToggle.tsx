"use client";

import type { JourneyView } from "@/lib/scene/viewMode";
import { chooseView } from "@/lib/scene/viewStore";
import styles from "./ViewToggle.module.css";

const VIEWS: readonly { view: JourneyView; label: string }[] = [
  { view: "first-person", label: "First person" },
  { view: "progression", label: "Progression" },
];

/** Switches the picture behind the page between climbing the route and
 *  watching the climber go up it. */
export function ViewToggle({ view }: { view: JourneyView }) {
  return (
    <fieldset className={styles.toggle}>
      <legend className="visually-hidden">View of the climb</legend>
      {VIEWS.map((v) => (
        <label key={v.view} className={styles.option}>
          <input
            type="radio"
            name="journey-view"
            className={styles.input}
            checked={v.view === view}
            onChange={() => chooseView(v.view)}
          />
          <span className={styles.face}>{v.label}</span>
        </label>
      ))}
    </fieldset>
  );
}
