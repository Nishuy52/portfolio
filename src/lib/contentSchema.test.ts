import { describe, expect, it } from "vitest";
import {
  ContentError,
  assertUnique,
  validateAbout,
  validateAlsoBuilt,
  validateApproach,
  validateContact,
  validateLead,
  validateProject,
  validateSummit,
  validateTrip,
} from "./contentSchema";

const FILE = "content/projects/demo.mdx";

const validProject = () => ({
  slug: "demo",
  title: "Demo",
  label: "Demo robot",
  pitch: 2,
  period: "2025–26",
  role: "Lead",
  team: "3",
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
      'unknown field "repo" (allowed: slug, title, label, pitch, period, role, team, stack, repos, summary, media)',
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
  it("validates approach, about, lead, summit and contact", () => {
    expect(validateApproach("a", { name: "N", headline: "H", sub: "S" })).toEqual({ name: "N", headline: "H", sub: "S" });
    expect(validateAbout("a", { title: "T", hardSkills: ["C"], languages: ["English"] })).toEqual({
      title: "T",
      hardSkills: ["C"],
      languages: ["English"],
    });
    expect(
      validateLead("l", { title: "On lead", entries: [{ role: "R", org: "O", period: "2024", detail: "D" }] }).entries,
    ).toEqual([{ role: "R", org: "O", period: "2024", detail: "D" }]);
    expect(validateSummit("s", { title: "T", closing: "C" })).toEqual({ title: "T", closing: "C" });
    expect(
      validateContact("c", { email: "a@b.co", linkedin: "https://linkedin.com/in/x", github: "https://github.com/x" }),
    ).toEqual({ email: "a@b.co", linkedin: "https://linkedin.com/in/x", github: "https://github.com/x" });
  });

  it("rejects unknown keys and bad values", () => {
    expect(() => validateApproach("a", { name: "N", headline: "H", sub: "S", altitude: 1 })).toThrow(
      'unknown field "altitude"',
    );
    expect(() => validateLead("l", { title: "T", entries: [{ role: "R", org: "O" }] })).toThrow(
      'missing required field "entries[0].period"',
    );
    expect(() =>
      validateContact("c", { email: "nope", linkedin: "https://linkedin.com/in/x", github: "https://github.com/x" }),
    ).toThrow('field "email" must be an email address');
    expect(() =>
      validateContact("c", {
        email: "a@b.co",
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
