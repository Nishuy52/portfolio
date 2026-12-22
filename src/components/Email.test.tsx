import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getContact } from "../lib/content";
import { splitEmail, spokenEmail } from "../lib/email";
import { Email } from "./Email";

describe("<Email>", () => {
  const address = getContact().email;
  const parts = splitEmail(address);

  it("splits an address into user and domain", () => {
    expect(splitEmail("a.b@mail.example.com")).toEqual({ user: "a.b", domain: "mail.example.com" });
    expect(spokenEmail("a.b", "mail.example.com")).toBe("a.b [at] mail [dot] example [dot] com");
  });

  it("server-renders the spoken fallback, never the literal address or a mailto", () => {
    const html = renderToString(<Email {...parts} />);
    expect(html).not.toContain(address);
    expect(html).not.toContain("mailto:");
    expect(html).not.toMatch(/[^\s"<>]+@[^\s"<>]+\.[a-z]{2,}/i);
    expect(html).toContain(`email: ${spokenEmail(parts.user, parts.domain)}`);
  });

  it("keeps the real address out of the props it is given", () => {
    expect(JSON.stringify(parts)).not.toContain(address);
  });
});
