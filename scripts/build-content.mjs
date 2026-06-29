import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "dist", "content");
mkdirSync(outDir, { recursive: true });

const entries = ["motocomfort-bridge", "supplier-collector", "supplier-site-panel"];

for (const name of entries) {
  await esbuild.build({
    entryPoints: [join(root, "src", "content", `${name}.ts`)],
    outfile: join(outDir, `${name}.js`),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    logLevel: "info",
  });
  console.log(`Built content/${name}.js`);
}
