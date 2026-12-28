/** Diagram sources above this fall back to the plain code block (a real diagram is a few hundred characters; mermaid's own limit is 50k). */
export const MERMAID_MAX_CHARS = 20_000;

type MermaidApi = Pick<
  typeof import("mermaid").default,
  "initialize" | "parse" | "render"
>;
const loadMermaid = async (): Promise<MermaidApi> =>
  (await import("mermaid")).default;

// Only mermaid's `base` theme takes custom variables; these are the Blue hour tokens from globals.css, converted to hex.
const THEME = {
  darkMode: true,
  background: "#0c1e2e",
  fontFamily: "var(--font-mona), ui-sans-serif, system-ui, sans-serif",
  fontSize: "13px",
  primaryColor: "#1e3246",
  primaryTextColor: "#f7f4ee",
  primaryBorderColor: "#72cde3",
  secondaryColor: "#23394d",
  secondaryTextColor: "#f7f4ee",
  secondaryBorderColor: "#72cde3",
  tertiaryColor: "#132638",
  tertiaryTextColor: "#abbec9",
  tertiaryBorderColor: "#40586d",
  lineColor: "#5f788a",
  textColor: "#abbec9",
  titleColor: "#f7f4ee",
  nodeTextColor: "#f7f4ee",
  mainBkg: "#1e3246",
  clusterBkg: "#132638",
  clusterBorder: "#40586d",
  edgeLabelBackground: "#132638",
  noteBkgColor: "#192d40",
  noteTextColor: "#f7f4ee",
  noteBorderColor: "#5f788a",
  actorBkg: "#1e3246",
  actorBorder: "#72cde3",
  actorTextColor: "#f7f4ee",
  actorLineColor: "#40586d",
  signalColor: "#abbec9",
  signalTextColor: "#f7f4ee",
  labelBoxBkgColor: "#192d40",
  labelBoxBorderColor: "#5f788a",
  labelTextColor: "#f7f4ee",
  loopTextColor: "#abbec9",
  activationBkgColor: "#23394d",
  activationBorderColor: "#5f788a",
  sequenceNumberColor: "#0c1e2e",
};

let counter = 0;
/** The SVG for a mermaid source, or null when it is too big or does not parse (the caller shows the code). `load` is a seam for tests. */
export async function drawMermaid(
  source: string,
  load: () => Promise<MermaidApi> = loadMermaid,
): Promise<string | null> {
  if (source.length > MERMAID_MAX_CHARS) return null;
  const id = `mermaid-${++counter}`;
  try {
    const mermaid = await load();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      look: "classic",
      themeVariables: THEME,
      flowchart: {
        curve: "basis",
        padding: 14,
        nodeSpacing: 36,
        rankSpacing: 44,
      },
      sequence: { mirrorActors: false },
    });
    await mermaid.parse(source);
    return (await mermaid.render(id, source)).svg;
  } catch {
    // A failed render can leave its scratch node in the body.
    if (typeof document !== "undefined")
      document.getElementById(`d${id}`)?.remove();
    return null;
  }
}
