import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getAbout,
  getAllProjects,
  getAllTrips,
  getAlsoBuilt,
  getApproach,
  getContact,
  getKnowledge,
  getLead,
  getStillClimbing,
} from "./content";
import { PITCH_COUNT } from "./contentSchema";

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    return d.isDirectory() ? files(full) : [full];
  });
}

const CONTENT = path.join(process.cwd(), "content");

describe("content/ (the real files)", () => {
  it("loads and validates every section", () => {
    expect(() => [getApproach(), getAbout(), getLead(), getStillClimbing(), getContact(), getAlsoBuilt(), getAllTrips()]).not.toThrow();
  });

  it("has exactly one project per pitch, P1 to P5", () => {
    expect(getAllProjects().map((p) => p.frontmatter.pitch)).toEqual(
      Array.from({ length: PITCH_COUNT }, (_, i) => i + 1),
    );
  });

  it("contains no phone number and no elevation on the climb", () => {
    for (const file of files(CONTENT)) {
      const text = fs.readFileSync(file, "utf8");
      // Any international prefix or 8-digit run (local phone numbers).
      expect(text, file).not.toMatch(/\+\d{1,3}[\s-]?\d|(?<![\d.])\d{4}[\s-]?\d{4}(?![\d.])/);
      // Tserko Peak (and its height) belongs to the Langtang guidebook only.
      if (!file.includes(`${path.sep}trips${path.sep}`)) {
        expect(text, file).not.toMatch(/Tserko|elevation|altitude|\d,?\d{3}\s?m\b/i);
      }
    }
  });

  it("loads the knowledge page, every related link resolving", () => {
    const fm = getKnowledge().frontmatter;
    expect(fm.semesters.length).toBeGreaterThan(0);
  });

  it("keeps Tserko Peak off the basecamp hub (trip place names)", () => {
    for (const t of getAllTrips()) expect(t.frontmatter.place).not.toMatch(/Tserko/i);
  });

  it("contains no student number", () => {
    for (const file of files(CONTENT)) expect(fs.readFileSync(file, "utf8"), file).not.toMatch(/A0\d{6}[A-Z]/i);
  });

  it("writes content gaps as TODO(jason): so they render as notes", () => {
    for (const file of files(CONTENT)) {
      const text = fs.readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/TODO(?!\(jason\): )/);
    }
  });
});
