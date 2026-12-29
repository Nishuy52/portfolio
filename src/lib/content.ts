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
import {
  assertUnique,
  validateAbout,
  validateAlsoBuilt,
  validateApproach,
  validateContact,
  validateKnowledge,
  validateKnowledgeLinks,
  validateDetours,
  validateLead,
  validateProject,
  validateStillClimbing,
  validateTrip,
} from "./contentSchema";

const CONTENT_DIR = path.join(process.cwd(), "content");

/* ---------- types ---------- */

export interface ProjectMedia {
  /** Site path under /media/, or an https URL. */
  src: string;
  alt: string;
  caption?: string;
}

export interface ProjectRepo {
  /** Short label, e.g. "Nav2 bringup". */
  name: string;
  url: string;
}

export interface ProjectFrontmatter {
  slug: string;
  title: string;
  /** Pitch number on the climb, 1–5, unique across projects. */
  pitch: number;
  period: string;
  role: string;
  stack: string[];
  repos: ProjectRepo[];
  media?: ProjectMedia[];
  summary: string;
}

export interface AlsoBuiltFrontmatter {
  slug: string;
  title: string;
  /** Position in the glacier-crossing list, unique. */
  order: number;
  period?: string;
  stack: string[];
  link?: string;
  oneLiner: string;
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
  /** Site path under /tracks/, if a track exists. */
  gpx?: string;
}

export interface ApproachFrontmatter {
  name: string;
  headline: string;
  sub: string;
}

export interface AboutFrontmatter {
  title: string;
  skills: string[];
  languages: string[];
}

export interface LeadRole {
  role: string;
  org: string;
  period: string;
}

export interface LeadEntry extends LeadRole {
  detail?: string;
  /** More roles on the same card. */
  also?: LeadRole[];
}

export interface LeadFrontmatter {
  title: string;
  subtitle: string;
  entries: LeadEntry[];
}

export interface DetoursFrontmatter {
  title: string;
  subtitle: string;
}

export interface StillClimbingFrontmatter {
  title: string;
  closing: string;
}

export interface ContactFrontmatter {
  /** The part before the "@"; kept apart from the domain so the address is never one string in source. */
  emailUser: string;
  emailDomain: string;
  linkedin: string;
  github: string;
}

export interface KnowledgeModule {
  /** Module code: an NUS code, or the host course code on exchange. */
  code: string;
  title: string;
  /** NUS module the host course maps to (exchange semesters only). */
  nusEquivalent?: string;
  /** True if the module runs on into the next semester (e.g. UREx). */
  continues?: boolean;
  /** One line on what Jason took from it. */
  takeaway: string;
  /** Site links: "/projects/<slug>" or "/projects#also-built-<slug>". */
  related: string[];
}

export interface KnowledgeSemester {
  /** Academic year, e.g. "AY24/25". */
  year: string;
  term: 1 | 2;
  /** Host institution for an exchange semester; absent means NUS. */
  host?: string;
  modules: KnowledgeModule[];
}

export interface KnowledgeFrontmatter {
  title: string;
  /** In order, oldest first. */
  semesters: KnowledgeSemester[];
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
    .sort()
    .map((f) => path.join(full, f));
}

function relName(file: string): string {
  return path.relative(process.cwd(), file).split(path.sep).join("/");
}

function readEntry(file: string): { data: Record<string, unknown>; body: string } {
  const { data, content } = matter(fs.readFileSync(file, "utf8"));
  return { data, body: content };
}

/** Load and validate every MDX file in `dir`. Throws (failing the build) on
 *  the first invalid file, naming the file and field. */
function loadAll<T>(
  dir: string,
  validate: (file: string, data: Record<string, unknown>, expectedSlug: string) => T,
): { file: string; entry: ContentEntry<T> }[] {
  return listMdx(dir).map((file) => {
    const rel = relName(file);
    const { data, body } = readEntry(file);
    return { file: rel, entry: { frontmatter: validate(rel, data, path.basename(file, ".mdx")), body } };
  });
}

/** Load one required MDX file, e.g. content/about.mdx. */
function loadOne<T>(name: string, validate: (file: string, data: Record<string, unknown>) => T): ContentEntry<T> {
  const file = path.join(CONTENT_DIR, `${name}.mdx`);
  const rel = relName(file);
  if (!fs.existsSync(file)) throw new Error(`[content] ${rel}: file is missing`);
  const { data, body } = readEntry(file);
  return { frontmatter: validate(rel, data), body };
}

/* ---------- projects ---------- */

/** All projects, ordered by pitch. */
export function getAllProjects(): ContentEntry<ProjectFrontmatter>[] {
  const all = loadAll("projects", validateProject);
  assertUnique(
    "pitch",
    all.map((p) => ({ file: p.file, value: p.entry.frontmatter.pitch })),
  );
  return all.map((p) => p.entry).sort((a, b) => a.frontmatter.pitch - b.frontmatter.pitch);
}

export function getProjectSlugs(): string[] {
  return getAllProjects().map((p) => p.frontmatter.slug);
}

export function getProject(slug: string): ContentEntry<ProjectFrontmatter> | null {
  return getAllProjects().find((p) => p.frontmatter.slug === slug) ?? null;
}

/* ---------- detours (glacier crossing) ---------- */

export function getAlsoBuilt(): AlsoBuiltFrontmatter[] {
  const all = loadAll("also-built", validateAlsoBuilt);
  assertUnique(
    "order",
    all.map((a) => ({ file: a.file, value: a.entry.frontmatter.order })),
  );
  return all.map((a) => a.entry.frontmatter).sort((a, b) => a.order - b.order);
}

/* ---------- single-file sections ---------- */

export const getApproach = () => loadOne("approach", validateApproach);
export const getAbout = () => loadOne("about", validateAbout);
export const getLead = () => loadOne("lead", validateLead);
/** Heading of the smaller projects, crossed on the glacier. */
export const getDetours = () => loadOne("detours", validateDetours);
export const getStillClimbing = () => loadOne("still-climbing", validateStillClimbing);
export const getContact = () => loadOne("contact", validateContact).frontmatter;

/* ---------- knowledge (modules by semester) ---------- */

/** Every link target a knowledge module may point at. */
export function knowledgeLinkTargets(): Map<string, string> {
  const targets = new Map<string, string>();
  for (const p of getAllProjects()) targets.set(`/projects/${p.frontmatter.slug}`, p.frontmatter.title);
  for (const a of getAlsoBuilt()) targets.set(`/projects#also-built-${a.slug}`, a.title);
  return targets;
}

export function getKnowledge(): ContentEntry<KnowledgeFrontmatter> {
  const entry = loadOne("knowledge", validateKnowledge);
  validateKnowledgeLinks("content/knowledge.mdx", entry.frontmatter, new Set(knowledgeLinkTargets().keys()));
  return entry;
}

/* ---------- trips ---------- */

export function getAllTrips(): ContentEntry<TripFrontmatter>[] {
  return loadAll("trips", validateTrip).map((t) => t.entry);
}

export function getTrip(slug: string): ContentEntry<TripFrontmatter> | null {
  return getAllTrips().find((t) => t.frontmatter.slug === slug) ?? null;
}
