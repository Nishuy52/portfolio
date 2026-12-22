import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { closesOnKey, closesOnPointer, menuReducer, type MenuState } from "./navMenu";

vi.mock("next/navigation", () => ({ usePathname: () => "/knowledge" }));

const { Nav, hereLabel } = await import("./Nav");

const closed: MenuState = { open: false, path: "/" };

describe("menuReducer", () => {
  it("toggles open and closed", () => {
    const opened = menuReducer(closed, { type: "toggle" });
    expect(opened).toEqual({ open: true, path: "/" });
    expect(menuReducer(opened, { type: "toggle" })).toEqual(closed);
  });

  it("close is a no-op when already closed", () => {
    expect(menuReducer(closed, { type: "close" })).toBe(closed);
    expect(menuReducer({ open: true, path: "/" }, { type: "close" })).toEqual(closed);
  });

  it("closes on a route change and keeps state on the same route", () => {
    const opened: MenuState = { open: true, path: "/" };
    expect(menuReducer(opened, { type: "route", path: "/knowledge" })).toEqual({ open: false, path: "/knowledge" });
    expect(menuReducer(opened, { type: "route", path: "/" })).toBe(opened);
  });
});

describe("close triggers", () => {
  it("Escape closes only an open menu", () => {
    expect(closesOnKey(true, "Escape")).toBe(true);
    expect(closesOnKey(true, "Esc")).toBe(true);
    expect(closesOnKey(true, "Enter")).toBe(false);
    expect(closesOnKey(false, "Escape")).toBe(false);
  });

  it("a pointerdown outside the nav closes it; inside does not", () => {
    const inside = { id: "inside" } as unknown as Node;
    const outside = { id: "outside" } as unknown as Node;
    const nav = { contains: (n: Node) => n === inside } as unknown as Node;
    expect(closesOnPointer(true, nav, outside)).toBe(true);
    expect(closesOnPointer(true, nav, inside)).toBe(false);
    expect(closesOnPointer(false, nav, outside)).toBe(false);
    expect(closesOnPointer(true, null, outside)).toBe(false);
  });
});

describe("<Nav>", () => {
  it("names the current section for the compact bar", () => {
    expect(hereLabel("/")).toBe("My journey");
    expect(hereLabel("/projects/x")).toBe("My journey");
    expect(hereLabel("/knowledge")).toBe("Knowledge");
    expect(hereLabel("/basecamp/trip")).toBe("Basecamp");
    expect(hereLabel("/basecamp/contact")).toBe("Contact");
    expect(hereLabel("/nowhere")).toBe("My journey");
  });

  it("server-renders the full link list and no menu button (no-JS fallback)", () => {
    const html = renderToString(<Nav />);
    for (const label of ["My journey", "Knowledge", "Basecamp", "CV", "Contact"]) expect(html).toContain(`>${label}</a>`);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("data-enhanced");
    expect(html).toMatch(/aria-current="page" href="\/knowledge"/);
  });
});
