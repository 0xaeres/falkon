import { useMemo } from "react";
import { Markdown } from "../markdown";
import { CiteNumber } from "./cite-number";

/** The answer as it is written. Laid out exactly as the finished one, so nothing moves when it is done. */
export function Writing({ text }: { text: string }) {
  const ids = [...new Set([...text.matchAll(/\[(\d+)\]/g)].map((match) => match[1]))].join();
  const citations = useMemo(
    () =>
      Object.fromEntries(
        (ids ? ids.split(",") : []).map((id) => [
          id,
          <span key={id} className="relative -top-0.5 mx-0.5 inline-block align-middle">
            <CiteNumber id={Number(id)} />
          </span>,
        ]),
      ),
    [ids],
  );
  if (!text) return null;
  return (
    <div className="answer-prose writing" aria-busy="true">
      <div className="answer-para">
        <Markdown text={text} citations={citations} final={false} />
      </div>
    </div>
  );
}
