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

function requireFields(file: string, data: Record<string, unknown>, fields: string[]): void {
  const missing = fields.filter((f) => data[f] === undefined || data[f] === null);
  if (missing.length) {
    throw new Error(`[content] ${path.relative(process.cwd(), file)} is missing frontmatter: ${missing.join(", ")}`);
  }
}

/* ---------- projects ---------- */

const PROJECT_FIELDS = ["slug", "title", "pitch", "period", "role", "team", "stack", "summary"];

function loadProject(file: string): ContentEntry<ProjectFrontmatter> {
  const { data, body } = readEntry(file);
  requireFields(file, data, PROJECT_FIELDS);
  return { frontmatter: data as unknown as ProjectFrontmatter, body };
}

/** All projects, ordered by pitch. */
export function getAllProjects(): ContentEntry<ProjectFrontmatter>[] {
  return listMdx("projects")
    .map(loadProject)
    .sort((a, b) => a.frontmatter.pitch - b.frontmatter.pitch);
}

export function getProjectSlugs(): string[] {
  return getAllProjects().map((p) => p.frontmatter.slug);
}

export function getProject(slug: string): ContentEntry<ProjectFrontmatter> | null {
  return getAllProjects().find((p) => p.frontmatter.slug === slug) ?? null;
}

/* ---------- trips ---------- */

const TRIP_FIELDS = ["slug", "place", "dates", "type", "routes"];

function loadTrip(file: string): ContentEntry<TripFrontmatter> {
  const { data, body } = readEntry(file);
  requireFields(file, data, TRIP_FIELDS);
  return { frontmatter: data as unknown as TripFrontmatter, body };
}

export function getAllTrips(): ContentEntry<TripFrontmatter>[] {
  return listMdx("trips").map(loadTrip);
}

export function getTrip(slug: string): ContentEntry<TripFrontmatter> | null {
  return getAllTrips().find((t) => t.frontmatter.slug === slug) ?? null;
}
