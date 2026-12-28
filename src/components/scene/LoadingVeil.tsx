import styles from "./LoadingVeil.module.css";

/** Over the home page while its scene loads (lib/loadingVeil): a still of the
 *  same view, and how far along it is. What is under it stays there for
 *  screen readers, and can be used. */
export function LoadingVeil() {
  return (
    <div className={styles.veil} aria-hidden="true">
      <div className={styles.picture} />
      <div className={styles.progress}>
        <span className="mono">Loading</span>
        <div className={styles.track}>
          <div className={styles.bar} />
        </div>
        <span className={styles.hint}>Best experienced on a desktop</span>
      </div>
    </div>
  );
}
