import { describe, expect, it } from "vitest";
import { PARSE_TOD_VARS_SOURCE, TOD_RESTORE_SCRIPT } from "./todRestore";
import { paletteAt } from "./timeOfDay";

// Execute the exact source that is inlined into <head>.
const parseTodVars = new Function(`${PARSE_TOD_VARS_SOURCE}; return parseTodVars;`)() as (
  json: string,
) => Record<string, string> | null;

const valid = () => {
  const p = paletteAt(0.5);
  return {
    "--tod": "0.5000",
    "--sky": p.sky,
    "--surface": p.surface,
    "--text": p.text,
    "--text-muted": p.textMuted,
    "--accent": p.accent,
  };
};
const parse = (v: unknown) => parseTodVars(JSON.stringify(v));

describe("parseTodVars (inline restore script)", () => {
  it("accepts a complete, valid saved state", () => {
    expect(parse(valid())).toEqual(valid());
  });

  it("accepts rgb() / rgba() colours as browsers may serialise them", () => {
    const v = { ...valid(), "--sky": "rgb(169, 203, 224)", "--accent": "rgba(138, 51, 18, 0.5)", "--text": "rgb(1,2,3)" };
    expect(parse(v)).toEqual(v);
  });

  it.each(["0", "1", "0.62", "1.0000"])("accepts --tod %j", (tod) => {
    expect(parse({ ...valid(), "--tod": tod })).not.toBeNull();
  });

  it.each(["-0.1", "1.01", "NaN", "Infinity", "", "0.5; background:red", "1e0", " ", "0x1"])(
    "rejects --tod %j",
    (tod) => {
      expect(parse({ ...valid(), "--tod": tod })).toBeNull();
    },
  );

  it.each([
    "red",
    "#fff",
    "#12345g",
    "#1234567",
    "rgb(256, 0, 0)",
    "rgb(1, 2)",
    "rgba(1, 2, 3, 2)",
    "url(https://evil.example/x)",
    "#123456; background: url(x)",
    "var(--x)",
    "expression(alert(1))",
  ])("rejects colour %j", (colour) => {
    expect(parse({ ...valid(), "--surface": colour })).toBeNull();
  });

  it("is all-or-nothing: a missing, extra or non-string key rejects the whole state", () => {
    const { "--accent": _accent, ...missing } = valid();
    void _accent;
    expect(parse(missing)).toBeNull();
    expect(parse({ ...valid(), "--evil": "#000000" })).toBeNull();
    expect(parse({ ...valid(), "--tod": 0.5 })).toBeNull();
  });

  it.each(["", "not json", "null", "[]", "42", '"#000000"'])("rejects malformed storage %j", (raw) => {
    expect(parseTodVars(raw)).toBeNull();
  });

  it("is embedded in the restore script", () => {
    expect(TOD_RESTORE_SCRIPT).toContain(PARSE_TOD_VARS_SOURCE);
    // the script itself must at least parse as JS
    expect(() => new Function(TOD_RESTORE_SCRIPT)).not.toThrow();
  });
});
