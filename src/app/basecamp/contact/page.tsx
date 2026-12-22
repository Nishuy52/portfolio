import type { Metadata } from "next";
import { Email } from "@/components/Email";
import { PageShell } from "@/components/PageShell";
import { getContact } from "@/lib/content";
import { splitEmail } from "@/lib/email";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "Call base",
  description: "Contact Jason Chen: email, LinkedIn, GitHub and CV.",
};

/** Basecamp radio: "Call base". Real content now; the radio styling and
 *  gear-wall entry arrive in phase 6. */
export default function ContactPage() {
  const contact = getContact();
  const channels = [
    {
      label: "LinkedIn",
      href: contact.linkedin,
      text: contact.linkedin.replace(/^https:\/\/(www\.)?/, ""),
      external: true,
    },
    {
      label: "GitHub",
      href: contact.github,
      text: contact.github.replace(/^https:\/\//, ""),
      external: true,
    },
    { label: "CV", href: "/cv.pdf", text: "Download CV (PDF)", external: false },
  ];

  return (
    <PageShell eyebrow="Basecamp · Radio" title="Call base">
      <p>The quickest way to reach me is email.</p>
      <ul className={styles.channels}>
        <li>
          <span className={`${styles.channel} mono`}>Email</span>
          <Email {...splitEmail(contact.email)} />
        </li>
        {channels.map((c) => (
          <li key={c.label}>
            <span className={`${styles.channel} mono`}>{c.label}</span>
            <a
              href={c.href}
              {...(c.external ? { target: "_blank", rel: "noopener" } : {})}
              {...(c.label === "CV" ? { download: "Jason-Chen-CV.pdf" } : {})}
            >
              {c.text}
              {c.external && <span aria-hidden="true"> ↗</span>}
            </a>
          </li>
        ))}
      </ul>
    </PageShell>
  );
}
