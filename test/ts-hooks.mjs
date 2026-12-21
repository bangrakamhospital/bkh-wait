// Module hooks for the tests (node --test with --experimental-strip-types):
// lets plain Node load the web app's TypeScript modules as Next.js does:
// extensionless relative imports and "@/..." resolve to .ts / .tsx files, and
// "server-only" (which throws outside React Server Components) is a no-op.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const EMPTY = "data:text/javascript,export {};";

function asTs(file) {
  for (const f of [file, `${file}.ts`, `${file}.tsx`, path.join(file, "index.ts")]) {
    if (existsSync(f) && !f.endsWith(path.sep) && path.extname(f)) return pathToFileURL(f).href;
  }
  return null;
}

export async function resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: EMPTY, shortCircuit: true };
  if (specifier.startsWith("@/")) {
    const url = asTs(path.join(SRC, specifier.slice(2)));
    if (url) return { url, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && !path.extname(specifier) && context.parentURL?.startsWith("file:")) {
    const url = asTs(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier));
    if (url) return { url, shortCircuit: true };
  }
  return next(specifier, context);
}
