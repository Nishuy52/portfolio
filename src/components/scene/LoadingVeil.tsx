import styles from "./LoadingVeil.module.css";

/** Over the home page while its scene loads (lib/loadingVeil). What is under
 *  it stays there for screen readers, and can be used. */
export function LoadingVeil() {
  return (
    <div className={styles.veil} aria-hidden="true">
      <div className={styles.mark}>
        <svg viewBox="0 0 120 64" width="120" height="64" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path strokeWidth="2.2" d="M4 60 26 38l8 5 24-37 13 18 7-6 14 21 7-3 17 24" />
          <path strokeWidth="1.3" d="m58 6-5 19 6 8-4 14M34 43l-3 12M78 18l2 15-6 9M92 39l-1 13" />
        </svg>
        <span className="mono">Loading</span>
      </div>
    </div>
  );
}
