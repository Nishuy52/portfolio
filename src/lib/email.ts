/** Human-readable, scraper-unfriendly form: "user [at] gmail [dot] com". */
export function spokenEmail(user: string, domain: string): string {
  return `${user} [at] ${domain.split(".").join(" [dot] ")}`;
}
