// Bundles the Nest app into dist/main.js so it runs under plain `node` (no tsx loader, no esbuild service at runtime).
import { build } from "esbuild";
import { keepSourceUrl } from "../../scripts/esbuild-keep-source-url.mjs";

await build({
  entryPoints: ["src/main.ts", "src/betaAccount.ts"],
  // Splitting moves the dynamically imported `ai` SDK into chunks under dist/chunks that load on first ask_codebase use;
  // a single-file bundle would still evaluate it at start. `node dist/main.js` is unchanged.
  outdir: "dist",
  splitting: true,
  entryNames: "[name]",
  chunkNames: "chunks/[name]-[hash]",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  tsconfig: "tsconfig.json", // experimentalDecorators: explicit @Inject keeps working
  // The generated Prisma client lives in node_modules; Nest loads these optional peers lazily and only when used.
  external: ["@prisma/client", "@nestjs/microservices", "@nestjs/websockets", "@nestjs/platform-socket.io", "class-validator", "class-transformer"],
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  plugins: [keepSourceUrl],
  logLevel: "warning",
});
