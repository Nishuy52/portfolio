/** Split an address into the two halves <Email> takes, so the full address
 *  never appears as one string in server HTML or the RSC payload. */
export function splitEmail(email: string): { user: string; domain: string } {
  const at = email.lastIndexOf("@");
  return { user: email.slice(0, at), domain: email.slice(at + 1) };
}

/** Human-readable, scraper-unfriendly form: "user [at] gmail [dot] com". */
export function spokenEmail(user: string, domain: string): string {
  return `${user} [at] ${domain.split(".").join(" [dot] ")}`;
}
