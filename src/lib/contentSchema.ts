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
  KnowledgeFrontmatter,
  KnowledgeModule,
  KnowledgeSemester,
  DetoursFrontmatter,
  LeadFrontmatter,
  ProjectFrontmatter,
  StillClimbingFrontmatter,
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

  const optBoolean = (field: string): boolean | undefined => {
    if (!has(field)) return undefined;
    const v = data[field];
    if (typeof v !== "boolean") fail(field, "true or false", v);
    return v as boolean;
  };

  return { only, has, string, optString, optBoolean, integer, stringArray, objectArray, httpsUrl, optHttpsUrl, sitePath };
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
  "pitch",
  "period",
  "role",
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
    pitch: c.integer("pitch", 1, PITCH_COUNT),
    period: c.string("period"),
    role: c.string("role"),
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

/** Validate an "Detours" entry (glacier crossing). */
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
  c.only(["title", "skills", "languages"]);
  const fm: AboutFrontmatter = {
    title: c.string("title"),
    skills: c.stringArray("skills"),
    languages: c.stringArray("languages"),
  };
  return fm;
}

export function validateLead(file: string, data: Data): LeadFrontmatter {
  const c = checker(file, data);
  c.only(["title", "subtitle", "entries"]);
  return {
    title: c.string("title"),
    subtitle: c.string("subtitle"),
    entries: c.objectArray("entries").map((e, i) => {
      const ec = checker(file, e, `entries[${i}].`);
      ec.only(["role", "org", "period", "detail", "also"]);
      const roleOf = (r: typeof ec) => ({ role: r.string("role"), org: r.string("org"), period: r.string("period") });
      const entry: LeadFrontmatter["entries"][number] = roleOf(ec);
      const detail = ec.optString("detail");
      if (detail !== undefined) entry.detail = detail;
      if (ec.has("also"))
        entry.also = ec.objectArray("also").map((r, k) => {
          const rc = checker(file, r, `entries[${i}].also[${k}].`);
          rc.only(["role", "org", "period"]);
          return roleOf(rc);
        });
      return entry;
    }),
  };
}

export function validateDetours(file: string, data: Data): DetoursFrontmatter {
  const c = checker(file, data);
  c.only(["title", "subtitle"]);
  return { title: c.string("title"), subtitle: c.string("subtitle") };
}

export function validateStillClimbing(file: string, data: Data): StillClimbingFrontmatter {
  const c = checker(file, data);
  c.only(["title", "closing"]);
  return { title: c.string("title"), closing: c.string("closing") };
}

const EMAIL_USER_RE = /^[^\s@]+$/;
const EMAIL_DOMAIN_RE = /^[^\s@.]+(?:\.[^\s@.]+)+$/;

export function validateContact(file: string, data: Data): ContactFrontmatter {
  const c = checker(file, data);
  c.only(["emailUser", "emailDomain", "linkedin", "github"]);
  const emailUser = c.string("emailUser");
  if (!EMAIL_USER_RE.test(emailUser)) {
    throw new ContentError(file, `field "emailUser" must be the part of an address before "@" (got "${emailUser}")`);
  }
  const emailDomain = c.string("emailDomain");
  if (!EMAIL_DOMAIN_RE.test(emailDomain)) {
    throw new ContentError(file, `field "emailDomain" must be a domain such as example.com (got "${emailDomain}")`);
  }
  return { emailUser, emailDomain, linkedin: c.httpsUrl("linkedin"), github: c.httpsUrl("github") };
}

/* ---------- knowledge (modules by semester) ---------- */

/** NUS module codes, e.g. CS1010, CG1111A, NGN2001I, GEA1000N. */
const NUS_CODE_RE = /^[A-Z]{2,4}\d{4}[A-Z]{0,2}$/;
/** Host course codes, e.g. TEK4030, IN3050, CMPE 3220. */
const HOST_CODE_RE = /^[A-Z]{2,5} ?\d{3,4}[A-Z]{0,2}$/;
const YEAR_RE = /^AY(\d{2})\/(\d{2})$/;
/** Where a module's related[] may point; resolved against real slugs by
 *  validateKnowledgeLinks. */
const RELATED_RE = /^\/projects(?:\/|#also-built-)[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function validateKnowledge(file: string, data: Data): KnowledgeFrontmatter {
  const c = checker(file, data);
  c.only(["title", "semesters"]);
  const semesters = c.objectArray("semesters");
  if (semesters.length === 0) throw new ContentError(file, 'field "semesters" must list at least one semester');

  const fm: KnowledgeFrontmatter = {
    title: c.string("title"),
    semesters: semesters.map((s, i) => {
      const at = `semesters[${i}].`;
      const sc = checker(file, s, at);
      sc.only(["year", "term", "host", "modules"]);
      const year = sc.string("year");
      const m = YEAR_RE.exec(year);
      if (!m || Number(m[2]) !== (Number(m[1]) + 1) % 100) {
        throw new ContentError(file, `field "${at}year" must look like "AY24/25" (got "${year}")`);
      }
      const semester: KnowledgeSemester = { year, term: sc.integer("term", 1, 2) as 1 | 2, modules: [] };
      const host = sc.optString("host");
      if (host !== undefined) semester.host = host;

      const seen = new Set<string>();
      semester.modules = sc.objectArray("modules").map((mod, j) => {
        const mat = `${at}modules[${j}].`;
        const mc = checker(file, mod, mat);
        mc.only(["code", "title", "nusEquivalent", "continues", "takeaway", "related"]);
        const code = mc.string("code");
        if (!(host ? HOST_CODE_RE : NUS_CODE_RE).test(code)) {
          throw new ContentError(file, `field "${mat}code" "${code}" is not a valid ${host ? "course" : "NUS module"} code`);
        }
        if (seen.has(code)) throw new ContentError(file, `duplicate module code "${code}" in ${year} semester ${semester.term}`);
        seen.add(code);

        const entry: KnowledgeModule = {
          code,
          title: mc.string("title"),
          takeaway: mc.string("takeaway"),
          related: mc.has("related") ? mc.stringArray("related") : [],
        };
        const nus = mc.optString("nusEquivalent");
        if (nus !== undefined) {
          if (!host) throw new ContentError(file, `field "${mat}nusEquivalent" is only allowed in an exchange semester (one with "host")`);
          if (!NUS_CODE_RE.test(nus)) throw new ContentError(file, `field "${mat}nusEquivalent" "${nus}" is not a valid NUS module code`);
          entry.nusEquivalent = nus;
        }
        if (mc.optBoolean("continues")) entry.continues = true;
        for (const link of entry.related) {
          if (!RELATED_RE.test(link)) {
            throw new ContentError(file, `field "${mat}related" entry "${link}" must be "/projects/<slug>" or "/projects#also-built-<slug>"`);
          }
        }
        return entry;
      });
      if (semester.modules.length === 0) throw new ContentError(file, `field "${at}modules" must list at least one module`);
      return semester;
    }),
  };

  // Oldest first, no repeats: compare (year, term) as one ordinal.
  const ordinal = (s: KnowledgeSemester) => Number(s.year.slice(2, 4)) * 2 + s.term;
  fm.semesters.forEach((s, i) => {
    const prev = fm.semesters[i - 1];
    if (prev && ordinal(s) <= ordinal(prev)) {
      throw new ContentError(file, `semesters must be in order, oldest first, without repeats (${s.year} semester ${s.term} follows ${prev.year} semester ${prev.term})`);
    }
  });
  fm.semesters.forEach((s, i) => {
    const next = fm.semesters[i + 1];
    for (const mod of s.modules.filter((x) => x.continues)) {
      if (!next || ordinal(next) !== ordinal(s) + 1) {
        throw new ContentError(file, `module "${mod.code}" continues, but ${s.year} semester ${s.term} has no following semester listed`);
      }
      if (next.modules.some((x) => x.code === mod.code)) {
        throw new ContentError(file, `module "${mod.code}" continues from ${s.year} semester ${s.term}; list it once, not again in the next semester`);
      }
    }
  });
  return fm;
}

/** Every related[] link must point at an existing project or also-built entry. */
export function validateKnowledgeLinks(file: string, fm: KnowledgeFrontmatter, targets: ReadonlySet<string>): void {
  for (const s of fm.semesters) {
    for (const m of s.modules) {
      for (const link of m.related) {
        if (!targets.has(link)) {
          throw new ContentError(file, `module "${m.code}" links to "${link}", which is not an existing project or also-built entry`);
        }
      }
    }
  }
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
