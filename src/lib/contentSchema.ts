/**
 * Frontmatter validation for content/ MDX files. Pure functions (no fs) so
 * they can be unit-tested; content.ts calls them at build time and any
 * failure aborts the build with the file and field named.
 */

import type { ProjectFrontmatter, TripFrontmatter } from "./content";

type Data = Record<string, unknown>;

export class ContentError extends Error {
  constructor(file: string, message: string) {
    super(`[content] ${file}: ${message}`);
    this.name = "ContentError";
  }
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (value instanceof Date) return "date (quote it in YAML)";
  return typeof value;
}

/** Field-level checks bound to one file, so every message names it. */
function checker(file: string, data: Data, prefix = "") {
  const fail = (field: string, expected: string, value: unknown): never => {
    throw new ContentError(
      file,
      value === undefined || value === null
        ? `missing required field "${prefix}${field}"`
        : `field "${prefix}${field}" must be ${expected} (got ${describe(value)})`,
    );
  };

  const has = (field: string) => data[field] !== undefined && data[field] !== null;

  const string = (field: string): string => {
    const v = data[field];
    if (typeof v !== "string" || v.trim() === "") fail(field, "a non-empty string", v === "" ? "empty string" : v);
    return v as string;
  };
  const optString = (field: string): string | undefined => (has(field) ? string(field) : undefined);

  const number = (field: string): number => {
    const v = data[field];
    if (typeof v !== "number" || !Number.isFinite(v)) fail(field, "a number", v);
    return v as number;
  };

  const stringArray = (field: string): string[] => {
    const v = data[field];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || x.trim() === "")) {
      fail(field, "a list of non-empty strings", v);
    }
    return v as string[];
  };

  const objectArray = (field: string): Data[] => {
    const v = data[field];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "object" || x === null || Array.isArray(x))) {
      fail(field, "a list of objects", v);
    }
    return v as Data[];
  };

  const url = (field: string): string | undefined => {
    if (!has(field)) return undefined;
    const v = string(field);
    let ok = false;
    try {
      const u = new URL(v);
      ok = u.protocol === "https:" || u.protocol === "http:";
    } catch {
      ok = false;
    }
    if (!ok) fail(field, "an http(s) URL", `"${v}"`);
    return v;
  };

  return { has, string, optString, number, stringArray, objectArray, url };
}

function checkSlug(file: string, slug: string, expectedSlug: string): void {
  if (slug !== expectedSlug) {
    throw new ContentError(file, `field "slug" is "${slug}" but must match the file name "${expectedSlug}"`);
  }
}

/** Validate project frontmatter. `expectedSlug` is the file name without .mdx. */
export function validateProject(file: string, data: Data, expectedSlug: string): ProjectFrontmatter {
  const c = checker(file, data);
  const fm: ProjectFrontmatter = {
    slug: c.string("slug"),
    title: c.string("title"),
    pitch: c.number("pitch"),
    period: c.string("period"),
    role: c.string("role"),
    team: c.string("team"),
    stack: c.stringArray("stack"),
    summary: c.string("summary"),
  };
  checkSlug(file, fm.slug, expectedSlug);
  const repo = c.url("repo");
  if (repo !== undefined) fm.repo = repo;
  if (c.has("media")) {
    fm.media = c.objectArray("media").map((m, i) => {
      const mc = checker(file, m, `media[${i}].`);
      const item = { src: mc.string("src"), alt: mc.string("alt") };
      const caption = mc.optString("caption");
      return caption === undefined ? item : { ...item, caption };
    });
  }
  return fm;
}

/** Validate trip frontmatter. `expectedSlug` is the file name without .mdx. */
export function validateTrip(file: string, data: Data, expectedSlug: string): TripFrontmatter {
  const c = checker(file, data);
  const fm: TripFrontmatter = {
    slug: c.string("slug"),
    place: c.string("place"),
    dates: c.string("dates"),
    type: c.string("type"),
    routes: c.objectArray("routes").map((r, i) => {
      const rc = checker(file, r, `routes[${i}].`);
      const route: TripFrontmatter["routes"][number] = { name: rc.string("name") };
      const grade = rc.optString("grade");
      const notes = rc.optString("notes");
      if (grade !== undefined) route.grade = grade;
      if (notes !== undefined) route.notes = notes;
      return route;
    }),
  };
  checkSlug(file, fm.slug, expectedSlug);
  const gpx = c.optString("gpx");
  if (gpx !== undefined) fm.gpx = gpx;
  return fm;
}

/** Throw if two entries share a slug, naming both files. */
export function assertUniqueSlugs(entries: { file: string; slug: string }[]): void {
  const seen = new Map<string, string>();
  for (const { file, slug } of entries) {
    const first = seen.get(slug);
    if (first) throw new ContentError(file, `duplicate slug "${slug}" (also used by ${first})`);
    seen.set(slug, file);
  }
}
