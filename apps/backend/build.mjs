// Bundles the worker into dist/index.js so it runs under plain `node` (no tsx loader, no esbuild service at runtime).
// An argument overrides the output directory (the bundle test).
import { build } from "esbuild";
import { keepSourceUrl } from "../../scripts/esbuild-keep-source-url.mjs";

await build({
  entryPoints: ["src/index.ts"],
  // Splitting keeps dynamic imports lazy, as under tsx.
  outdir: process.argv[2] ?? "dist",
  splitting: true,
  entryNames: "[name]",
  chunkNames: "chunks/[name]-[hash]",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // The generated Prisma client lives in node_modules. google-gax reads its protos beside itself (__dirname).
  external: ["@prisma/client", "@google-cloud/secret-manager"],
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  plugins: [keepSourceUrl],
  logLevel: "warning",
});
