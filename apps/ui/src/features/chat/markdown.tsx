"use client";

import {
  createContext,
  isValidElement,
  memo,
  useContext,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Diagram } from "@falkon/contracts";
import { ArchifyBlock } from "./archify-block";
import { CodeBlock } from "./code-block";
import { MermaidBlock } from "./mermaid-block";

type Node = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
};

const isCite = (node?: Node) => node?.properties?.dataCite !== undefined;
const isSpace = (node?: Node) => node?.type === "text" && !node.value!.trim();

/** Formatting inside a sentence. Links are left whole, so one address stays one link. */
const FORMAT = new Set(["strong", "em", "del"]);

/** The words of a node; code counts as one plain word, so a dot in it ends nothing. */
const words = (node: Node): string =>
  node.tagName === "code" ? "x" : (node.value ?? node.children?.map(words).join("") ?? "");

/** Cuts text after every sentence, and formatting there and around its citations: each sentence is then a run of whole nodes. */
const cut = (nodes: Node[]): Node[] =>
  nodes.flatMap((node) => {
    if (node.type === "text") return (node.value!.match(/[^]*?[.!?]\s+|[^]+$/g) ?? []).map((value) => ({ ...node, value }));
    if (!FORMAT.has(node.tagName ?? "")) return [node];
    const pieces: Node[] = [];
    let open = false;
    for (const child of cut(node.children ?? [])) {
      if (isCite(child)) pieces.push(child);
      else if (open) pieces.at(-1)!.children!.push(child);
      else pieces.push({ ...node, children: [child] });
      open = !isCite(child) && !/[.!?]\s+$/.test(words(child));
    }
    return pieces;
  });

/** Takes what `edge` matches off the start (0) or the end (-1) of a node, however deep it sits. */
const strip = (node: Node, edge: RegExp, at: 0 | -1): [Node, string] => {
  if (node.type === "text") {
    const off = edge.exec(node.value!)![0];
    return [{ ...node, value: at ? node.value!.slice(0, node.value!.length - off.length) : node.value!.slice(off.length) }, off];
  }
  if (!FORMAT.has(node.tagName ?? "") || !node.children?.length) return [node, ""];
  const [child, off] = strip(node.children.at(at)!, edge, at);
  return [{ ...node, children: node.children.with(at, child) }, off];
};

/** Wraps the words each citation proves, back to the last full stop or citation, in a span that carries the citation's id. */
function markProofs(children: Node[]) {
  const nodes = cut(children);
  if (!nodes.some(isCite)) return children;
  const out: Node[] = [];
  let sentence: Node[] = [];
  const flush = () => (out.push(...sentence), (sentence = []));
  for (const child of nodes) {
    if (!isCite(child)) {
      // Only words start the next sentence: the space after a full stop still belongs to a citation that follows it.
      const text = words(child);
      if (text.trim() && /[.!?]\s+$/.test(sentence.map(words).join("") + /^\s*/.exec(text)![0])) flush();
      sentence.push(child);
      continue;
    }
    const id = child.properties!.dataCite as string;
    if (sentence.every(isSpace)) {
      // "[1][2]": both prove the same words.
      const proof = isCite(out.at(-1)) ? out.findLast((node) => node.properties?.dataProof) : undefined;
      if (proof) proof.properties = { dataProof: `${proof.properties!.dataProof} ${id}` };
      flush();
    } else {
      // Punctuation left from the sentence before, and the space before the number, stay outside.
      const [head, lead] = strip(sentence[0], /^[\s.,;:)]*/, 0);
      sentence[0] = head;
      const [end, space] = strip(sentence.at(-1)!, /\s*$/, -1);
      sentence[sentence.length - 1] = end;
      if (lead) out.push({ type: "text", value: lead });
      out.push({ type: "element", tagName: "span", properties: { dataProof: id }, children: sentence });
      if (space) out.push({ type: "text", value: space });
      sentence = [];
    }
    out.push(child);
  }
  flush();
  return out;
}

/** Turns `[n]` in prose into a marker element for each known citation; inside code the engine's zero-width space after `[` is dropped so `[n]` reads literally. */
const rehypeCitations = (ids: Set<number>) => (tree: Node) => {
  const walk = (parent: Node, inCode: boolean) => {
    parent.children = parent.children?.flatMap((child): Node[] => {
      if (child.type === "element") {
        walk(
          child,
          inCode || child.tagName === "code" || child.tagName === "pre",
        );
        return [child];
      }
      if (child.type !== "text") return [child];
      if (inCode)
        return [{ ...child, value: child.value!.replace(/\[\u200b/g, "[") }];
      return child.value!.split(/(\[\d+\])/).flatMap((part): Node[] => {
        const id = /^\[(\d+)\]$/.exec(part)?.[1];
        if (id && ids.has(Number(id)))
          return [
            {
              type: "element",
              tagName: "span",
              properties: { dataCite: id },
              children: [],
            },
          ];
        return part ? [{ type: "text", value: part }] : [];
      });
    });
    // A formatted part is marked with the sentence around it, not by itself.
    if (parent.children && !FORMAT.has(parent.tagName ?? "")) parent.children = markProofs(parent.children);
  };
  walk(tree, false);
};

const safeHref = (href?: string) =>
  href && /^(https?:|mailto:)/i.test(href) ? href : undefined;

const Citations = createContext<{ citations: Record<number, ReactNode>; lit?: number | null }>({ citations: {} });
const Diagrams = createContext<Diagram[]>([]);

function Span(props: { children?: ReactNode }) {
  const { citations, lit } = useContext(Citations);
  const { "data-cite": id, "data-proof": proof } = props as { "data-cite"?: string; "data-proof"?: string };
  if (id) return <>{citations[Number(id)]}</>;
  const on = !!lit && !!proof?.split(" ").includes(String(lit));
  return (
    <span data-proof={proof} data-lit={on || undefined}>
      {props.children}
    </span>
  );
}

/** Module-level so React sees the same component types on every render (no remount of citation buttons, diagrams or copy state). Citations reach the span through context. */
const base: Components = {
  a: ({ href, children }) => {
    const safe = safeHref(href);
    return safe ? (
      <a href={safe} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <>{children}</>
    );
  },
  img: () => null,
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  span: Span,
};
const withPre = (final: boolean): Components => ({
  ...base,
  pre: ({ children }) => {
    const el = isValidElement<{ className?: string; children?: ReactNode }>(
      children,
    )
      ? children
      : undefined;
    const lang = /language-(\S+)/.exec(el?.props.className ?? "")?.[1];
    const code = String(el?.props.children ?? "").replace(/\n$/, "");
    if (lang === "archify" && final) return <ArchifyFence code={code} />;
    return lang === "mermaid" && final ? (
      <MermaidBlock source={code} />
    ) : (
      <CodeBlock lang={lang} code={code} />
    );
  },
});

/** A finished answer's ```archify fence: the diagram the engine rendered from this exact source, else the code (invalid or beyond the cap). */
function ArchifyFence({ code }: { code: string }) {
  const diagram = useContext(Diagrams).find((d) => d.source === code.trim());
  return diagram ? (
    <ArchifyBlock diagram={diagram} />
  ) : (
    <CodeBlock lang="archify" code={code} />
  );
}
const finalComponents = withPre(true);
const streamingComponents = withPre(false);
/** The stable components object for a render mode (exported so a test can pin its identity). */
export const componentsFor = (final: boolean) =>
  final ? finalComponents : streamingComponents;

/** Parsed once per text: opening a source only re-renders the citations and the sentences they mark. */
const Parsed = memo(function Parsed({ text, ids, final }: { text: string; ids: string; final: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[[rehypeCitations, new Set(ids ? ids.split(",").map(Number) : [])]]}
      components={componentsFor(final)}
    >
      {text}
    </ReactMarkdown>
  );
});

const NO_DIAGRAMS: Diagram[] = [];

/** Model output as GFM Markdown. Raw HTML is not parsed into elements, images are dropped, links are http(s)/mailto only; `final` false (streaming) keeps mermaid as code. */
export function Markdown({
  text,
  citations = {},
  lit,
  final = true,
  diagrams = NO_DIAGRAMS,
}: {
  text: string;
  citations?: Record<number, ReactNode>;
  /** The open source: the words it proves are lit. */
  lit?: number | null;
  final?: boolean;
  /** The answer's rendered archify diagrams; a finished ```archify fence with a matching source shows as one. */
  diagrams?: Diagram[];
}) {
  return (
    <Citations.Provider value={{ citations, lit }}>
      <Diagrams.Provider value={diagrams}>
        <Parsed text={text} ids={Object.keys(citations).join()} final={final} />
      </Diagrams.Provider>
    </Citations.Provider>
  );
}
