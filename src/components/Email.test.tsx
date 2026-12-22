import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getContact } from "../lib/content";
import { spokenEmail } from "../lib/email";
import { Email } from "./Email";

describe("<Email>", () => {
  const { emailUser: user, emailDomain: domain } = getContact();
  const address = [user, domain].join("@");

  it("speaks an address as words", () => {
    expect(spokenEmail("a.b", "mail.example.com")).toBe("a.b [at] mail [dot] example [dot] com");
  });

  it("server-renders the spoken fallback, never the literal address or a mailto", () => {
    const html = renderToString(<Email user={user} domain={domain} />);
    expect(html).not.toContain(address);
    expect(html).not.toContain("mailto:");
    expect(html).not.toMatch(/[^\s"<>]+@[^\s"<>]+\.[a-z]{2,}/i);
    expect(html).toContain(`email: ${spokenEmail(user, domain)}`);
  });

  it("keeps the real address out of the props it is given", () => {
    expect(JSON.stringify({ user, domain })).not.toContain(address);
  });
});
