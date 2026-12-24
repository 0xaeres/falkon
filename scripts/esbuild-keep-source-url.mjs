// Shared by the api and backend bundle builds (esbuild plugin).
import fs from "node:fs";
import { pathToFileURL } from "node:url";

// Workspace sources locate files (JSON schemas) relative to import.meta.url; pin it to the source file, not dist/.
export const keepSourceUrl = {
  name: "keep-source-url",
  setup(b) {
    b.onLoad({ filter: /\/packages\/[^/]+\/src\/.*\.ts$/ }, ({ path }) => {
      const source = fs.readFileSync(path, "utf8");
      return { contents: source.replaceAll("import.meta.url", JSON.stringify(pathToFileURL(path).href)), loader: "ts" };
    });
  },
};
