import { MDXRemote } from "next-mdx-remote/rsc";

/** Renders an MDX body (frontmatter already stripped) on the server.
 *  Custom components for case studies get registered here in later phases. */
export function Mdx({ source }: { source: string }) {
  return <MDXRemote source={source} />;
}
