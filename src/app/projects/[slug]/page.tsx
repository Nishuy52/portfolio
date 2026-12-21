import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Mdx } from "@/components/Mdx";
import { PageShell } from "@/components/PageShell";
import { getProject, getProjectSlugs } from "@/lib/content";

export const dynamicParams = false;

export function generateStaticParams() {
  return getProjectSlugs().map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/projects/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const project = getProject(slug);
  if (!project) return {};
  return { title: project.frontmatter.title, description: project.frontmatter.summary };
}

export default async function ProjectPage({
  params,
}: PageProps<"/projects/[slug]">) {
  const { slug } = await params;
  const project = getProject(slug);
  if (!project) notFound();
  const { frontmatter: fm, body } = project;

  return (
    <PageShell eyebrow={`P${fm.pitch} · ${fm.title} · ${fm.period}`} title={fm.title}>
      <dl className="mono">
        <dt>Role</dt>
        <dd>{fm.role}</dd>
        <dt>Team</dt>
        <dd>{fm.team}</dd>
        <dt>Stack</dt>
        <dd>{fm.stack.join(" · ")}</dd>
        {fm.repo && (
          <>
            <dt>Repo</dt>
            <dd>
              <a href={fm.repo}>{fm.repo.replace("https://", "")}</a>
            </dd>
          </>
        )}
      </dl>
      <p>{fm.summary}</p>
      <Mdx source={body} />
    </PageShell>
  );
}
