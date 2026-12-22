import Image from "next/image";
import type { ProjectMedia } from "@/lib/content";
import styles from "./MediaGallery.module.css";

/**
 * Case-study figures from frontmatter `media[]`. Local /media/ files go
 * through next/image (lazy, responsive sizes); https URLs are plain lazy
 * <img>s, since remote hosts are not configured for the image optimiser.
 * Renders nothing when there is no media.
 */
export function MediaGallery({ media }: { media: readonly ProjectMedia[] | undefined }) {
  if (!media || media.length === 0) return null;
  return (
    <section aria-labelledby="media-title" className={styles.gallery}>
      <h2 id="media-title">Media</h2>
      <div className={styles.grid}>
        {media.map((m) => (
          <figure key={m.src} className={styles.figure}>
            <div className={styles.frame}>
              {m.src.startsWith("/media/") ? (
                <Image src={m.src} alt={m.alt} fill sizes="(max-width: 52rem) 100vw, 48rem" loading="lazy" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- remote media, not optimised
                <img src={m.src} alt={m.alt} loading="lazy" decoding="async" />
              )}
            </div>
            {m.caption && <figcaption className={styles.caption}>{m.caption}</figcaption>}
          </figure>
        ))}
      </div>
    </section>
  );
}
