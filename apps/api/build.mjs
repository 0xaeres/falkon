// Bundles the Nest app into dist/main.js so it runs under plain `node` (no tsx loader, no esbuild service at runtime).
// An argument overrides the output directory (the bundle test).
import { build } from "esbuild";
import { keepSourceUrl } from "../../scripts/esbuild-keep-source-url.mjs";

await build({
  entryPoints: ["src/main.ts", "src/betaAccount.ts"],
  // Splitting moves the dynamically imported `ai` SDK into chunks under dist/chunks that load on first ask_codebase use;
  // a single-file bundle would still evaluate it at start. `node dist/main.js` is unchanged.
  outdir: process.argv[2] ?? "dist",
  splitting: true,
  entryNames: "[name]",
  chunkNames: "chunks/[name]-[hash]",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  tsconfig: "tsconfig.json", // experimentalDecorators: explicit @Inject keeps working
  // The generated Prisma client lives in node_modules; google-gax reads its protos beside itself (__dirname); Nest loads these optional peers lazily and only when used.
  external: ["@prisma/client", "@google-cloud/secret-manager", "@nestjs/microservices", "@nestjs/websockets", "@nestjs/platform-socket.io", "class-validator", "class-transformer"],
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  plugins: [keepSourceUrl],
  logLevel: "warning",
});
