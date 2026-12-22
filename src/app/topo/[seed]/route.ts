import { TOPO_SEEDS, topoSvg } from "@/lib/topo";

/**
 * /topo/<seed>.svg: deterministic contour texture, generated at build time
 * (one static file per seed) and used as a CSS mask by <Topo>, so the path
 * data never bloats the HTML. Unknown seeds 404.
 */
export const dynamicParams = false;

export function generateStaticParams() {
  return TOPO_SEEDS.map((seed) => ({ seed: `${seed}.svg` }));
}

export async function GET(_request: Request, { params }: RouteContext<"/topo/[seed]">) {
  const { seed: file } = await params;
  const seed = file.replace(/\.svg$/, "");
  if (!file.endsWith(".svg") || !TOPO_SEEDS.includes(seed)) {
    return new Response("Not found", { status: 404 });
  }
  return new Response(topoSvg(seed), {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
