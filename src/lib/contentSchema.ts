/**
 * Frontmatter validation for content/ MDX files. Pure functions (no fs) so
 * they can be unit-tested; content.ts calls them at build time and any
 * failure aborts the build with the file and field named.
 *
 * Every object is strict: an unknown key is an error (usually a typo that
 * would otherwise be silently ignored).
 */

import type {
  AboutFrontmatter,
  AlsoBuiltFrontmatter,
  ApproachFrontmatter,
  ContactFrontmatter,
  LeadFrontmatter,
  ProjectFrontmatter,
  SummitFrontmatter,
  TripFrontmatter,
} from "./content";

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

/** Number of pitches on the climb (SPEC §5). */
export const PITCH_COUNT = 5;

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Site-relative path segments: letters, digits, dot, dash, underscore. */
const SAFE_PATH_RE = /^(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;

/** A site-relative path under `prefix` (e.g. "/media/"), with no "..",
 *  no scheme, no query and no empty segments. */
function isSitePath(value: string, prefix: string): boolean {
  if (!value.startsWith(prefix) || value.length === prefix.length) return false;
  if (!SAFE_PATH_RE.test(value)) return false;
  return !value.split("/").some((seg) => seg === "." || seg === "..");
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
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

  /** Reject keys outside `allowed`, naming the first unknown one. */
  const only = (allowed: readonly string[]): void => {
    const unknown = Object.keys(data).filter((k) => !allowed.includes(k));
    if (unknown.length > 0) {
      throw new ContentError(file, `unknown field "${prefix}${unknown[0]}" (allowed: ${allowed.join(", ")})`);
    }
  };

  const has = (field: string) => data[field] !== undefined && data[field] !== null;

  const string = (field: string): string => {
    const v = data[field];
    if (typeof v !== "string" || v.trim() === "") fail(field, "a non-empty string", v === "" ? "empty string" : v);
    return v as string;
  };
  const optString = (field: string): string | undefined => (has(field) ? string(field) : undefined);

  const integer = (field: string, min: number, max: number): number => {
    const v = data[field];
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
      fail(field, `an integer from ${min} to ${max}`, v);
    }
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

  const httpsUrl = (field: string): string => {
    const v = string(field);
    if (!isHttpsUrl(v)) fail(field, "an https URL", v);
    return v;
  };
  const optHttpsUrl = (field: string): string | undefined => (has(field) ? httpsUrl(field) : undefined);

  const sitePath = (field: string, pathPrefix: string, allowHttps: boolean): string => {
    const v = string(field);
    if (!isSitePath(v, pathPrefix) && !(allowHttps && isHttpsUrl(v))) {
      fail(field, `a site path under ${pathPrefix} (no "..", no scheme)${allowHttps ? " or an https URL" : ""}`, v);
    }
    return v;
  };

  return { only, has, string, optString, integer, stringArray, objectArray, httpsUrl, optHttpsUrl, sitePath };
}

function checkSlug(file: string, slug: string, expectedSlug: string): void {
  if (slug !== expectedSlug) {
    throw new ContentError(file, `field "slug" is "${slug}" but must match the file name "${expectedSlug}"`);
  }
  if (!SLUG_RE.test(slug)) {
    throw new ContentError(file, `field "slug" "${slug}" must be lowercase letters, digits and single dashes`);
  }
}

const PROJECT_KEYS = [
  "slug",
  "title",
  "label",
  "pitch",
  "period",
  "role",
  "team",
  "stack",
  "repos",
  "summary",
  "media",
] as const;

/** Validate project frontmatter. `expectedSlug` is the file name without .mdx. */
export function validateProject(file: string, data: Data, expectedSlug: string): ProjectFrontmatter {
  const c = checker(file, data);
  c.only(PROJECT_KEYS);
  const fm: ProjectFrontmatter = {
    slug: c.string("slug"),
    title: c.string("title"),
    label: c.string("label"),
    pitch: c.integer("pitch", 1, PITCH_COUNT),
    period: c.string("period"),
    role: c.string("role"),
    team: c.string("team"),
    stack: c.stringArray("stack"),
    repos: c.has("repos")
      ? c.objectArray("repos").map((r, i) => {
          const rc = checker(file, r, `repos[${i}].`);
          rc.only(["name", "url"]);
          return { name: rc.string("name"), url: rc.httpsUrl("url") };
        })
      : [],
    summary: c.string("summary"),
  };
  checkSlug(file, fm.slug, expectedSlug);
  if (c.has("media")) {
    fm.media = c.objectArray("media").map((m, i) => {
      const mc = checker(file, m, `media[${i}].`);
      mc.only(["src", "alt", "caption"]);
      const item = { src: mc.sitePath("src", "/media/", true), alt: mc.string("alt") };
      const caption = mc.optString("caption");
      return caption === undefined ? item : { ...item, caption };
    });
  }
  return fm;
}

/** Validate an "Also built" entry (glacier crossing). */
export function validateAlsoBuilt(file: string, data: Data, expectedSlug: string): AlsoBuiltFrontmatter {
  const c = checker(file, data);
  c.only(["slug", "title", "order", "period", "stack", "link", "oneLiner"]);
  const fm: AlsoBuiltFrontmatter = {
    slug: c.string("slug"),
    title: c.string("title"),
    order: c.integer("order", 1, 99),
    stack: c.stringArray("stack"),
    oneLiner: c.string("oneLiner"),
  };
  checkSlug(file, fm.slug, expectedSlug);
  const period = c.optString("period");
  if (period !== undefined) fm.period = period;
  const link = c.optHttpsUrl("link");
  if (link !== undefined) fm.link = link;
  return fm;
}

/** Validate trip frontmatter. `expectedSlug` is the file name without .mdx. */
export function validateTrip(file: string, data: Data, expectedSlug: string): TripFrontmatter {
  const c = checker(file, data);
  c.only(["slug", "place", "dates", "type", "routes", "gpx"]);
  const fm: TripFrontmatter = {
    slug: c.string("slug"),
    place: c.string("place"),
    dates: c.string("dates"),
    type: c.string("type"),
    routes: c.objectArray("routes").map((r, i) => {
      const rc = checker(file, r, `routes[${i}].`);
      rc.only(["name", "grade", "notes"]);
      const route: TripFrontmatter["routes"][number] = { name: rc.string("name") };
      const grade = rc.optString("grade");
      const notes = rc.optString("notes");
      if (grade !== undefined) route.grade = grade;
      if (notes !== undefined) route.notes = notes;
      return route;
    }),
  };
  checkSlug(file, fm.slug, expectedSlug);
  if (c.has("gpx")) fm.gpx = c.sitePath("gpx", "/tracks/", false);
  return fm;
}

/* ---------- single-file sections of the climb ---------- */

export function validateApproach(file: string, data: Data): ApproachFrontmatter {
  const c = checker(file, data);
  c.only(["name", "headline", "sub"]);
  return { name: c.string("name"), headline: c.string("headline"), sub: c.string("sub") };
}

export function validateAbout(file: string, data: Data): AboutFrontmatter {
  const c = checker(file, data);
  c.only(["title", "hardSkills", "softSkills", "languages"]);
  const fm: AboutFrontmatter = {
    title: c.string("title"),
    hardSkills: c.stringArray("hardSkills"),
    languages: c.stringArray("languages"),
  };
  if (c.has("softSkills")) fm.softSkills = c.stringArray("softSkills");
  return fm;
}

export function validateLead(file: string, data: Data): LeadFrontmatter {
  const c = checker(file, data);
  c.only(["title", "entries"]);
  return {
    title: c.string("title"),
    entries: c.objectArray("entries").map((e, i) => {
      const ec = checker(file, e, `entries[${i}].`);
      ec.only(["role", "org", "period", "detail"]);
      const entry: LeadFrontmatter["entries"][number] = {
        role: ec.string("role"),
        org: ec.string("org"),
        period: ec.string("period"),
      };
      const detail = ec.optString("detail");
      if (detail !== undefined) entry.detail = detail;
      return entry;
    }),
  };
}

export function validateSummit(file: string, data: Data): SummitFrontmatter {
  const c = checker(file, data);
  c.only(["title", "closing"]);
  return { title: c.string("title"), closing: c.string("closing") };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateContact(file: string, data: Data): ContactFrontmatter {
  const c = checker(file, data);
  c.only(["email", "linkedin", "github"]);
  const email = c.string("email");
  if (!EMAIL_RE.test(email)) throw new ContentError(file, `field "email" must be an email address (got "${email}")`);
  return { email, linkedin: c.httpsUrl("linkedin"), github: c.httpsUrl("github") };
}

/* ---------- cross-file checks ---------- */

/**
 * Throw if two files share a value for `field`, naming both files. Used for
 * values that are not tied to the file name (pitch numbers, list order);
 * slugs need no such check because each must equal its file name.
 */
export function assertUnique(field: string, entries: { file: string; value: string | number }[]): void {
  const seen = new Map<string | number, string>();
  for (const { file, value } of entries) {
    const first = seen.get(value);
    if (first) throw new ContentError(file, `duplicate ${field} ${JSON.stringify(value)} (also used by ${first})`);
    seen.set(value, file);
  }
}
