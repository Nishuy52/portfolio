import { TOPO_SEEDS } from "@/lib/topo";
import styles from "./Topo.module.css";

/**
 * Decorative topographic contours, filling the nearest positioned ancestor.
 * The lines are a static, build-time SVG (/topo/<seed>.svg, deterministic)
 * used as a mask over the muted text colour at --contour-opacity, so they
 * follow the time of day and the contrast test covers them (see
 * timeOfDay.test.ts). Purely decorative: aria-hidden, no pointer events.
 */
export function Topo({ seed }: { seed: string }) {
  if (!TOPO_SEEDS.includes(seed)) throw new Error(`[topo] unknown seed "${seed}" (add it to TOPO_SEEDS)`);
  const url = `url(/topo/${seed}.svg)`;
  return <div className={styles.topo} style={{ maskImage: url, WebkitMaskImage: url }} aria-hidden="true" />;
}
