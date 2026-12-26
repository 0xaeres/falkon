import { Horizon } from "@/components/layout/horizon";
import { Skeleton } from "@/components/ui/skeleton";
import { AskFrame } from "./ask-frame";

/** The shape of what is coming: a thread's question and answer, or the question box on the horizon. */
export function ChatSkeleton({ home = false }: { home?: boolean }) {
  return (
    <AskFrame>
      <Horizon at={home ? "home" : "foot"} />
      {home ? (
        <div role="status" aria-label="Loading Ask" className="mx-auto w-full max-w-[45rem] px-4 pt-[calc(var(--home-line)-3.75rem)] md:px-6">
          <div className="glass h-[6.625rem] rounded-[22px]" />
        </div>
      ) : (
        <div
          role="status"
          aria-label="Loading this question"
          className="mx-auto w-full max-w-[45rem] flex-1 px-4 pt-8 md:px-6 md:pt-16 xl:max-w-[76rem] xl:pr-[30.5rem]"
        >
          <Skeleton className="h-9 w-[80%]" />
          <Skeleton className="mt-7 h-5 w-64" />
          <div className="mt-8 grid gap-3">
            {[100, 94, 97, 60].map((width) => (
              <Skeleton key={width} className="h-4" style={{ width: `${width}%` }} />
            ))}
          </div>
        </div>
      )}
    </AskFrame>
  );
}
