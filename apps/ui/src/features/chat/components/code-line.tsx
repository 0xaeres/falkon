const TOKENS =
  /("[^"\n]*"|'[^'\n]*'|\/\/.*$|\b(?:async|await|const|return|this|export|function|public|void|true|false)\b)/g;
const KEYWORD = /^(async|await|const|return|this|export|function|public|void|true|false)$/;

export function CodeLine({ line }: { line: string }) {
  return line.split(TOKENS).map((part, index) => (
    <span
      key={index}
      className={
        part.startsWith("//")
          ? "syntax-comment"
          : /^["']/.test(part)
            ? "syntax-string"
            : KEYWORD.test(part)
              ? "syntax-keyword"
              : undefined
      }
    >
      {part}
    </span>
  ));
}
