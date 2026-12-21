import { describe, expect, it } from "vitest";
import { ContentError, assertUniqueSlugs, validateProject, validateTrip } from "./contentSchema";

const FILE = "content/projects/demo.mdx";

const validProject = () => ({
  slug: "demo",
  title: "Demo",
  pitch: 2,
  period: "2025–26",
  role: "Lead",
  team: "3",
  stack: ["ROS 2", "C++"],
  repo: "https://github.com/example/demo",
  summary: "A demo project.",
});

const validTrip = () => ({
  slug: "langtang",
  place: "Langtang (Tserko Peak)",
  dates: "May 2026",
  type: "alpine",
  routes: [{ name: "Tserko Peak", notes: "Summit" }],
});

describe("validateProject", () => {
  it("accepts valid frontmatter", () => {
    expect(validateProject(FILE, validProject(), "demo")).toEqual(validProject());
  });

  it("accepts a project without the optional repo", () => {
    const { repo: _repo, ...rest } = validProject();
    void _repo;
    expect(validateProject(FILE, rest, "demo").repo).toBeUndefined();
  });

  it("rejects a missing field, naming file and field", () => {
    const { title: _title, ...rest } = validProject();
    void _title;
    expect(() => validateProject(FILE, rest, "demo")).toThrow(
      '[content] content/projects/demo.mdx: missing required field "title"',
    );
  });

  it.each([
    ["pitch", "2", 'field "pitch" must be a number (got string)'],
    ["stack", "ROS 2", 'field "stack" must be a list of non-empty strings (got string)'],
    ["stack", ["ROS 2", 3], 'field "stack" must be a list of non-empty strings (got array)'],
    ["title", 42, 'field "title" must be a non-empty string (got number)'],
    ["period", new Date("2025-01-01"), 'field "period" must be a non-empty string (got date (quote it in YAML))'],
    ["repo", "not a url", 'field "repo" must be an http(s) URL (got string)'],
    ["repo", "ftp://example.com/x", 'field "repo" must be an http(s) URL (got string)'],
  ])("rejects wrong type for %s (%j)", (field, value, message) => {
    const data = { ...validProject(), [field]: value };
    expect(() => validateProject(FILE, data, "demo")).toThrow(ContentError);
    expect(() => validateProject(FILE, data, "demo")).toThrow(`${FILE}: ${message}`);
  });

  it("validates media items with their index", () => {
    const data = { ...validProject(), media: [{ src: "/a.jpg", alt: "A" }, { src: "/b.jpg" }] };
    expect(() => validateProject(FILE, data, "demo")).toThrow('missing required field "media[1].alt"');
  });

  it("requires slug to match the file name", () => {
    expect(() => validateProject(FILE, validProject(), "other-name")).toThrow(
      'field "slug" is "demo" but must match the file name "other-name"',
    );
  });
});

describe("validateTrip", () => {
  it("accepts valid frontmatter", () => {
    expect(validateTrip("content/trips/langtang.mdx", validTrip(), "langtang")).toEqual(validTrip());
  });

  it("rejects a route without a name", () => {
    const data = { ...validTrip(), routes: [{ grade: "PD" }] };
    expect(() => validateTrip("content/trips/langtang.mdx", data, "langtang")).toThrow(
      'missing required field "routes[0].name"',
    );
  });

  it("requires slug to match the file name", () => {
    expect(() => validateTrip("content/trips/x.mdx", validTrip(), "x")).toThrow("must match the file name");
  });
});

describe("assertUniqueSlugs", () => {
  it("passes distinct slugs", () => {
    expect(() =>
      assertUniqueSlugs([
        { file: "a.mdx", slug: "a" },
        { file: "b.mdx", slug: "b" },
      ]),
    ).not.toThrow();
  });

  it("rejects a duplicate slug, naming both files", () => {
    expect(() =>
      assertUniqueSlugs([
        { file: "content/projects/a.mdx", slug: "same" },
        { file: "content/projects/b.mdx", slug: "same" },
      ]),
    ).toThrow('[content] content/projects/b.mdx: duplicate slug "same" (also used by content/projects/a.mdx)');
  });
});
