import { describe, expect, it } from "vitest";
import { createContextLossTracker } from "./contextLoss";

describe("context loss classification", () => {
  it("ignores the loss R3F forces while unmounting (mode change remount)", () => {
    const t = createContextLossTracker();
    t.dispose();
    expect(t.lost()).toBe("ignore");
    expect(t.timedOut()).toBe("ignore");
  });

  it("ignores our own teardown even after a restore was used up", () => {
    const t = createContextLossTracker();
    expect(t.lost()).toBe("await-restore");
    expect(t.restored()).toBe(true);
    t.dispose();
    expect(t.lost()).toBe("ignore");
  });

  it("waits for one restore on a genuine loss, then carries on", () => {
    const t = createContextLossTracker();
    expect(t.lost()).toBe("await-restore");
    expect(t.restored()).toBe(true);
    // The timeout of the loss that was restored does nothing.
    expect(t.timedOut()).toBe("ignore");
  });

  it("falls back on a second genuine loss", () => {
    const t = createContextLossTracker();
    t.lost();
    t.restored();
    expect(t.lost()).toBe("fallback");
    // Once failed, nothing more is reported.
    expect(t.lost()).toBe("ignore");
    expect(t.restored()).toBe(false);
  });

  it("falls back when the browser never restores the context", () => {
    const t = createContextLossTracker();
    expect(t.lost()).toBe("await-restore");
    expect(t.timedOut()).toBe("fallback");
    expect(t.restored()).toBe(false);
  });

  it("does not treat a stray restore (no loss pending) as a recovery", () => {
    const t = createContextLossTracker();
    expect(t.restored()).toBe(false);
    expect(t.lost()).toBe("await-restore");
  });

  it("with no restores allowed, a genuine loss falls back at once", () => {
    expect(createContextLossTracker({ maxRestores: 0 }).lost()).toBe("fallback");
  });
});
