/** Lets Node run the site's own TypeScript as it is: finds "@/..." and
 *  imports without an ending. Node takes the types off itself. */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));
/** Every source file that was loaded, relative to the root. */
export const loaded = new Set();

registerHooks({
  resolve(specifier, context, next) {
    const own = specifier.startsWith("@/") ? new URL(`src/${specifier.slice(2)}`, pathToFileURL(root)) : specifier.startsWith(".") && context.parentURL ? new URL(specifier, context.parentURL) : null;
    if (!own) return next(specifier, context);
    const found = [own.href, `${own.href}.ts`, `${own.href}/index.ts`].find((f) => /\.\w+$/.test(f) && existsSync(fileURLToPath(f)));
    if (!found) return next(specifier, context);
    if (found.endsWith(".ts")) loaded.add(decodeURIComponent(found.slice(pathToFileURL(root).href.length)));
    return next(found, context);
  },
});
