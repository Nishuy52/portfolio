/**
 * Content loader for MDX files under `content/` (SPEC §8).
 *
 * Frontmatter is parsed with gray-matter (cheap, no MDX compile) so listing
 * pages and generateStaticParams stay fast; the body is rendered separately
 * with next-mdx-remote's RSC <MDXRemote>. Server-only: uses node:fs.
 */

import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { assertUniqueSlugs, validateProject, validateTrip } from "./contentSchema";

const CONTENT_DIR = path.join(process.cwd(), "content");

/* ---------- types ---------- */

export interface ProjectMedia {
  src: string;
  alt: string;
  caption?: string;
}

export interface ProjectFrontmatter {
  slug: string;
  title: string;
  /** Pitch number on the climb, 1–5. */
  pitch: number;
  period: string;
  role: string;
  team: string;
  stack: string[];
  repo?: string;
  media?: ProjectMedia[];
  summary: string;
}

export interface TripRoute {
  name: string;
  grade?: string;
  notes?: string;
}

export interface TripFrontmatter {
  /** URL segment, e.g. "langtang". */
  slug: string;
  place: string;
  dates: string;
  type: string;
  routes: TripRoute[];
  /** File name under public/tracks/, if a track exists. */
  gpx?: string;
}

export interface ContentEntry<T> {
  frontmatter: T;
  /** MDX body with the frontmatter block stripped. */
  body: string;
}

/* ---------- helpers ---------- */

function listMdx(dir: string): string[] {
  const full = path.join(CONTENT_DIR, dir);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full)
    .filter((f) => f.endsWith(".mdx"))
    .map((f) => path.join(full, f));
}

function readEntry(file: string): { data: Record<string, unknown>; body: string } {
  const { data, content } = matter(fs.readFileSync(file, "utf8"));
  return { data, body: content };
}

/** Load and validate every MDX file in `dir`. Throws (failing the build) on
 *  the first invalid file, naming the file and field. */
function loadAll<T extends { slug: string }>(
  dir: string,
  validate: (file: string, data: Record<string, unknown>, expectedSlug: string) => T,
): ContentEntry<T>[] {
  const entries = listMdx(dir).map((file) => {
    const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
    const { data, body } = readEntry(file);
    const frontmatter = validate(rel, data, path.basename(file, ".mdx"));
    return { rel, entry: { frontmatter, body } };
  });
  assertUniqueSlugs(entries.map((e) => ({ file: e.rel, slug: e.entry.frontmatter.slug })));
  return entries.map((e) => e.entry);
}

/* ---------- projects ---------- */

/** All projects, ordered by pitch. */
export function getAllProjects(): ContentEntry<ProjectFrontmatter>[] {
  return loadAll("projects", validateProject).sort((a, b) => a.frontmatter.pitch - b.frontmatter.pitch);
}

export function getProjectSlugs(): string[] {
  return getAllProjects().map((p) => p.frontmatter.slug);
}

export function getProject(slug: string): ContentEntry<ProjectFrontmatter> | null {
  return getAllProjects().find((p) => p.frontmatter.slug === slug) ?? null;
}

/* ---------- trips ---------- */

export function getAllTrips(): ContentEntry<TripFrontmatter>[] {
  return loadAll("trips", validateTrip);
}

export function getTrip(slug: string): ContentEntry<TripFrontmatter> | null {
  return getAllTrips().find((t) => t.frontmatter.slug === slug) ?? null;
}
