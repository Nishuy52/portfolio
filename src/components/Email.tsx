"use client";

import { useSyncExternalStore } from "react";
import { spokenEmail } from "@/lib/email";

const noop = () => () => {};

/**
 * Lightly obfuscated email link. The server (and no-JS) render is plain text,
 * "email: user [at] domain [dot] tld"; after hydration it becomes a normal
 * mailto link, so it is keyboard-focusable and read as a link by screen
 * readers. The address is only assembled in the browser.
 */
export function Email({ user, domain, className }: { user: string; domain: string; className?: string }) {
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );

  if (!hydrated) {
    return <span className={className}>{`email: ${spokenEmail(user, domain)}`}</span>;
  }
  const address = `${user}@${domain}`;
  return (
    <a className={className} href={`mailto:${address}`}>
      {address}
    </a>
  );
}
