import { describe, expect, it } from "vitest";
import {
  ContentError,
  assertUnique,
  validateAbout,
  validateAlsoBuilt,
  validateApproach,
  validateContact,
  validateKnowledge,
  validateKnowledgeLinks,
  validateLead,
  validateProject,
  validateStillClimbing,
  validateTrip,
} from "./contentSchema";

const FILE = "content/projects/demo.mdx";

const validProject = () => ({
  slug: "demo",
  title: "Demo",
  pitch: 2,
  period: "2025–26",
  role: "Lead",
  stack: ["ROS 2", "C++"],
  repos: [{ name: "Code", url: "https://github.com/example/demo" }],
  summary: "A demo project.",
});

const validTrip = () => ({
  slug: "langtang",
  place: "Langtang (Tserko Peak)",
  dates: "May 2026",
  type: "alpine",
  routes: [{ name: "Tserko Peak", notes: "Summit" }],
});

const project = (patch: Record<string, unknown>) => validateProject(FILE, { ...validProject(), ...patch }, "demo");

describe("validateProject", () => {
  it("accepts valid frontmatter", () => {
    expect(validateProject(FILE, validProject(), "demo")).toEqual(validProject());
  });

  it("defaults repos to an empty list", () => {
    const { repos: _repos, ...rest } = validProject();
    void _repos;
    expect(validateProject(FILE, rest, "demo").repos).toEqual([]);
  });

  it("rejects a missing field, naming file and field", () => {
    const { title: _title, ...rest } = validProject();
    void _title;
    expect(() => validateProject(FILE, rest, "demo")).toThrow(
      '[content] content/projects/demo.mdx: missing required field "title"',
    );
  });

  it.each([
    ["pitch", "2", 'field "pitch" must be an integer from 1 to 5 (got string)'],
    ["stack", "ROS 2", 'field "stack" must be a list of non-empty strings (got string)'],
    ["stack", ["ROS 2", 3], 'field "stack" must be a list of non-empty strings (got array)'],
    ["title", 42, 'field "title" must be a non-empty string (got number)'],
    ["period", new Date("2025-01-01"), 'field "period" must be a non-empty string (got date (quote it in YAML))'],
    ["repos", "https://github.com/x/y", 'field "repos" must be a list of objects (got string)'],
  ])("rejects wrong type for %s (%j)", (field, value, message) => {
    expect(() => project({ [field]: value })).toThrow(ContentError);
    expect(() => project({ [field]: value })).toThrow(`${FILE}: ${message}`);
  });

  it.each([0, 6, 2.5, -1, Number.NaN, Number.POSITIVE_INFINITY])("rejects pitch %s", (pitch) => {
    expect(() => project({ pitch })).toThrow('field "pitch" must be an integer from 1 to 5');
  });

  it.each([1, 5])("accepts pitch %s", (pitch) => {
    expect(project({ pitch }).pitch).toBe(pitch);
  });

  it.each(["not a url", "ftp://example.com/x", "http://github.com/x", "javascript:alert(1)"])(
    "rejects repo url %j",
    (url) => {
      expect(() => project({ repos: [{ name: "Code", url }] })).toThrow('field "repos[0].url" must be an https URL');
    },
  );

  it("rejects unknown keys with the allowed list", () => {
    expect(() => project({ repo: "https://github.com/x/y" })).toThrow(
      'unknown field "repo" (allowed: slug, title, pitch, period, role, stack, repos, summary, media)',
    );
    expect(() => project({ repos: [{ name: "a", url: "https://a.example", stars: 3 }] })).toThrow(
      'unknown field "repos[0].stars"',
    );
    expect(() => project({ media: [{ src: "/media/a.jpg", alt: "A", width: 3 }] })).toThrow(
      'unknown field "media[0].width"',
    );
  });

  it("validates media items with their index", () => {
    expect(() => project({ media: [{ src: "/media/a.jpg", alt: "A" }, { src: "/media/b.jpg" }] })).toThrow(
      'missing required field "media[1].alt"',
    );
  });

  it.each(["/media/a.jpg", "/media/p1/robot-01.webp", "https://cdn.example.com/a.jpg"])(
    "accepts media src %j",
    (src) => {
      expect(project({ media: [{ src, alt: "A" }] }).media?.[0].src).toBe(src);
    },
  );

  it.each([
    "/media/../secret.jpg",
    "/media/a/../../b.jpg",
    "/media/",
    "/photos/a.jpg",
    "media/a.jpg",
    "//evil.example/media/a.jpg",
    "/media//a.jpg",
    "/media/a.jpg?x=1",
    "http://example.com/a.jpg",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "file:///tmp/a.jpg",
  ])("rejects media src %j", (src) => {
    expect(() => project({ media: [{ src, alt: "A" }] })).toThrow('field "media[0].src" must be a site path under /media/');
  });

  it("requires slug to match the file name", () => {
    expect(() => validateProject(FILE, validProject(), "other-name")).toThrow(
      'field "slug" is "demo" but must match the file name "other-name"',
    );
  });

  it("requires a URL-safe slug", () => {
    expect(() => validateProject("content/projects/Demo_1.mdx", { ...validProject(), slug: "Demo_1" }, "Demo_1")).toThrow(
      "must be lowercase letters, digits and single dashes",
    );
  });
});

describe("validateAlsoBuilt", () => {
  const F = "content/also-built/x.mdx";
  const valid = () => ({ slug: "x", title: "X", order: 1, period: "2026", stack: ["C"], oneLiner: "Did X." });

  it("accepts an entry with and without a link", () => {
    expect(validateAlsoBuilt(F, valid(), "x")).toEqual(valid());
    expect(validateAlsoBuilt(F, { ...valid(), link: "https://github.com/a/b" }, "x").link).toBe("https://github.com/a/b");
  });

  it("rejects a non-https link, a bad order and unknown keys", () => {
    expect(() => validateAlsoBuilt(F, { ...valid(), link: "http://a.example" }, "x")).toThrow("must be an https URL");
    expect(() => validateAlsoBuilt(F, { ...valid(), order: 0 }, "x")).toThrow('field "order" must be an integer');
    expect(() => validateAlsoBuilt(F, { ...valid(), url: "https://a.example" }, "x")).toThrow('unknown field "url"');
  });
});

describe("validateTrip", () => {
  const F = "content/trips/langtang.mdx";

  it("accepts valid frontmatter", () => {
    expect(validateTrip(F, validTrip(), "langtang")).toEqual(validTrip());
  });

  it("rejects a route without a name", () => {
    expect(() => validateTrip(F, { ...validTrip(), routes: [{ grade: "PD" }] }, "langtang")).toThrow(
      'missing required field "routes[0].name"',
    );
  });

  it("requires slug to match the file name", () => {
    expect(() => validateTrip("content/trips/x.mdx", validTrip(), "x")).toThrow("must match the file name");
  });

  it("accepts a gpx path under /tracks/", () => {
    expect(validateTrip(F, { ...validTrip(), gpx: "/tracks/langtang.geojson" }, "langtang").gpx).toBe(
      "/tracks/langtang.geojson",
    );
  });

  it.each(["langtang.geojson", "/tracks/../x.geojson", "https://example.com/tracks/x.geojson", "/media/x.geojson"])(
    "rejects gpx %j",
    (gpx) => {
      expect(() => validateTrip(F, { ...validTrip(), gpx }, "langtang")).toThrow(
        'field "gpx" must be a site path under /tracks/',
      );
    },
  );

  it("rejects unknown keys", () => {
    expect(() => validateTrip(F, { ...validTrip(), elevation: 5749 }, "langtang")).toThrow('unknown field "elevation"');
    expect(() => validateTrip(F, { ...validTrip(), routes: [{ name: "a", height: 1 }] }, "langtang")).toThrow(
      'unknown field "routes[0].height"',
    );
  });
});

describe("single-file sections", () => {
  it("validates approach, about, lead, still-climbing and contact", () => {
    expect(validateApproach("a", { name: "N", headline: "H", sub: "S" })).toEqual({ name: "N", headline: "H", sub: "S" });
    expect(validateAbout("a", { title: "T", skills: ["C"], languages: ["English"] })).toEqual({
      title: "T",
      skills: ["C"],
      languages: ["English"],
    });
    expect(
      validateLead("l", { title: "On lead", subtitle: "S", entries: [{ role: "R", org: "O", period: "2024", detail: "D" }] }).entries,
    ).toEqual([{ role: "R", org: "O", period: "2024", detail: "D" }]);
    const two = [{ role: "R", org: "O", period: "2024", also: [{ role: "Q", org: "P", period: "2023" }] }];
    expect(validateLead("l", { title: "On lead", subtitle: "S", entries: two }).entries).toEqual(two);
    expect(validateStillClimbing("s", { title: "T", closing: "C" })).toEqual({ title: "T", closing: "C" });
    expect(
      validateContact("c", {
        emailUser: "a",
        emailDomain: "b.co",
        linkedin: "https://linkedin.com/in/x",
        github: "https://github.com/x",
      }),
    ).toEqual({ emailUser: "a", emailDomain: "b.co", linkedin: "https://linkedin.com/in/x", github: "https://github.com/x" });
  });

  it("rejects unknown keys and bad values", () => {
    expect(() => validateApproach("a", { name: "N", headline: "H", sub: "S", altitude: 1 })).toThrow(
      'unknown field "altitude"',
    );
    expect(() => validateLead("l", { title: "T", subtitle: "S", entries: [{ role: "R", org: "O" }] })).toThrow(
      'missing required field "entries[0].period"',
    );
    expect(() =>
      validateContact("c", {
        emailUser: "a@b",
        emailDomain: "b.co",
        linkedin: "https://linkedin.com/in/x",
        github: "https://github.com/x",
      }),
    ).toThrow('field "emailUser" must be the part of an address before "@"');
    expect(() =>
      validateContact("c", {
        emailUser: "a",
        emailDomain: "localhost",
        linkedin: "https://linkedin.com/in/x",
        github: "https://github.com/x",
      }),
    ).toThrow('field "emailDomain" must be a domain');
    expect(() =>
      validateContact("c", {
        email: "a@b.co",
        linkedin: "https://linkedin.com/in/x",
        github: "https://github.com/x",
      }),
    ).toThrow('unknown field "email"');
    expect(() =>
      validateContact("c", {
        emailUser: "a",
        emailDomain: "b.co",
        phone: "x",
        linkedin: "https://linkedin.com/in/x",
        github: "https://github.com/x",
      }),
    ).toThrow('unknown field "phone"');
  });
});

describe("assertUnique", () => {
  it("passes distinct values", () => {
    expect(() =>
      assertUnique("pitch", [
        { file: "a.mdx", value: 1 },
        { file: "b.mdx", value: 2 },
      ]),
    ).not.toThrow();
  });

  it("rejects a duplicate pitch, naming both files", () => {
    expect(() =>
      assertUnique("pitch", [
        { file: "content/projects/a.mdx", value: 2 },
        { file: "content/projects/b.mdx", value: 2 },
      ]),
    ).toThrow("[content] content/projects/b.mdx: duplicate pitch 2 (also used by content/projects/a.mdx)");
  });
});

describe("validateKnowledge", () => {
  const KFILE = "content/knowledge.mdx";
  const mod = (code: string, patch: Record<string, unknown> = {}) => ({
    code,
    title: `Module ${code}`,
    takeaway: "TODO(jason): one-line takeaway.",
    ...patch,
  });
  const valid = () => ({
    title: "Knowledge",
    semesters: [
      { year: "AY24/25", term: 1, modules: [mod("CS1010"), mod("CDE2605R", { continues: true })] },
      { year: "AY24/25", term: 2, modules: [mod("CDE2310", { related: ["/projects/demo"] })] },
      {
        year: "AY26/27",
        term: 2,
        host: "University of Vermont",
        modules: [mod("CMPE 3220", { nusEquivalent: "CG3207", related: ["/projects#also-built-demo"] })],
      },
    ],
  });
  const k = (data: Record<string, unknown>) => validateKnowledge(KFILE, data);
  const withSem = (i: number, patch: Record<string, unknown>) => {
    const d = valid();
    d.semesters[i] = { ...d.semesters[i], ...patch } as (typeof d.semesters)[number];
    return d;
  };

  it("accepts valid data, defaulting related to []", () => {
    const fm = k(valid());
    expect(fm.semesters[0].modules[0]).toEqual(mod("CS1010", { related: [] }));
    expect(fm.semesters[0].modules[1].continues).toBe(true);
    expect(fm.semesters[2].modules[0].nusEquivalent).toBe("CG3207");
  });

  it("rejects unknown keys at every level", () => {
    expect(() => k({ ...valid(), grades: true })).toThrow('unknown field "grades"');
    expect(() => k(withSem(0, { gpa: 5 }))).toThrow('unknown field "semesters[0].gpa"');
    expect(() => k(withSem(0, { modules: [mod("CS1010", { grade: "A" })] }))).toThrow(
      'unknown field "semesters[0].modules[0].grade"',
    );
  });

  it.each(["2024/25", "AY24/26", "AY24-25", "ay24/25"])("rejects year %j", (year) => {
    expect(() => k(withSem(0, { year }))).toThrow('field "semesters[0].year" must look like "AY24/25"');
  });

  it.each([0, 3, "1"])("rejects term %j", (term) => {
    expect(() => k(withSem(0, { term }))).toThrow('field "semesters[0].term" must be an integer from 1 to 2');
  });

  it("requires semesters oldest first, without repeats", () => {
    const d = valid();
    d.semesters.reverse();
    expect(() => k(d)).toThrow("semesters must be in order, oldest first");
    expect(() => k(withSem(1, { term: 1 }))).toThrow("semesters must be in order, oldest first, without repeats");
  });

  it("rejects duplicate codes within a semester", () => {
    expect(() => k(withSem(0, { modules: [mod("CS1010"), mod("CS1010")] }))).toThrow(
      'duplicate module code "CS1010" in AY24/25 semester 1',
    );
  });

  it("rejects malformed NUS codes and host codes", () => {
    expect(() => k(withSem(0, { modules: [mod("cs1010")] }))).toThrow("is not a valid NUS module code");
    expect(() => k(withSem(2, { modules: [mod("Computer Architecture")] }))).toThrow("is not a valid course code");
  });

  it("allows nusEquivalent only on exchange semesters, as an NUS code", () => {
    expect(() => k(withSem(0, { modules: [mod("CS1010", { nusEquivalent: "CS1010" })] }))).toThrow(
      "only allowed in an exchange semester",
    );
    expect(() => k(withSem(2, { modules: [mod("CMPE 3220", { nusEquivalent: "CMPE 3220" })] }))).toThrow(
      "is not a valid NUS module code",
    );
  });

  it("checks continuing modules against the next semester", () => {
    expect(() => k(withSem(1, { modules: [mod("CDE2605R")] }))).toThrow("list it once, not again");
    const d = valid();
    d.semesters.splice(1, 1);
    expect(() => k(d)).toThrow('module "CDE2605R" continues, but AY24/25 semester 1 has no following semester');
  });

  it.each(["/projects/../x", "https://example.com", "/basecamp", "#also-built-x", "/projects/Demo"])(
    "rejects related link %j",
    (link) => {
      expect(() => k(withSem(0, { modules: [mod("CS1010", { related: [link] })] }))).toThrow(
        'must be "/projects/<slug>" or "/projects#also-built-<slug>"',
      );
    },
  );

  it("rejects related links that do not resolve", () => {
    const fm = k(valid());
    expect(() => validateKnowledgeLinks(KFILE, fm, new Set(["/projects/demo", "/projects#also-built-demo"]))).not.toThrow();
    expect(() => validateKnowledgeLinks(KFILE, fm, new Set(["/projects/demo"]))).toThrow(
      'module "CMPE 3220" links to "/projects#also-built-demo", which is not an existing project or also-built entry',
    );
  });
});
