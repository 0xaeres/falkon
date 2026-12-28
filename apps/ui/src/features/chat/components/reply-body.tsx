import type { Answer } from "@falkon/contracts";
import { Markdown } from "../markdown";
import { QuestionRow, QuestionRows } from "./question-row";

/** A conversational reply: plain prose and a few questions, each asked with a click. */
export function ReplyBody({ answer, onAsk }: { answer: Answer; onAsk: (question: string) => void }) {
  return (
    <>
      <div className="answer-prose">
        {answer.paragraphs.map((paragraph, index) => (
          <div key={index} className="answer-para">
            <Markdown text={paragraph.text} />
          </div>
        ))}
      </div>
      {answer.suggestions.length > 0 && (
        <div className="-mx-4">
          <QuestionRows title="Try asking">
            {answer.suggestions.map((suggestion) => (
              <QuestionRow key={suggestion} text={suggestion} onAsk={() => onAsk(suggestion)} />
            ))}
          </QuestionRows>
        </div>
      )}
    </>
  );
}
