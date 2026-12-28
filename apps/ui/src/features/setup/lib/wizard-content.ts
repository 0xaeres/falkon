import type { Provider } from "@falkon/contracts";

export const providers: { id: Provider; name: string; description: string }[] = [
  { id: "github", name: "GitHub", description: "github.com" },
  { id: "github-enterprise", name: "GitHub Enterprise", description: "Your company’s own server" },
];
export const steps = ["Connect", "Name", "Repositories", "Review"];
export function slug(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 63)
    .replace(/-$/g, "");
}
