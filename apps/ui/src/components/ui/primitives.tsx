import type { ReactNode } from "react";
import { AlertTriangle, Info, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Mark } from "./brand";
import { Alert, AlertDescription, AlertTitle } from "./alert";
import { Button } from "./button";

export type Tone = "green" | "blue" | "amber" | "red" | "";

const DOT: Record<Tone, string> = {
  green: "bg-success",
  blue: "bg-info animate-blink",
  amber: "bg-warning",
  red: "bg-destructive",
  "": "bg-faint",
};
/** A state colour; always rendered next to its label. */
export function StateDot({
  tone,
  className,
}: {
  tone: Tone;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full",
        DOT[tone],
        className,
      )}
    />
  );
}

/** Inline notice: info, warning, or error. Errors are announced. */
export function Notice({
  children,
  title,
  tone = "",
  className,
}: {
  children?: ReactNode;
  title?: ReactNode;
  tone?: "" | "warn" | "err";
  className?: string;
}) {
  const Icon =
    tone === "err" ? XCircle : tone === "warn" ? AlertTriangle : Info;
  return (
    <Alert
      variant={
        tone === "err" ? "destructive" : tone === "warn" ? "warning" : "default"
      }
      role={tone === "err" ? "alert" : undefined}
      className={className}
    >
      <Icon />
      {title && <AlertTitle className="line-clamp-none">{title}</AlertTitle>}
      {children && <AlertDescription>{children}</AlertDescription>}
    </Alert>
  );
}

/** Route-level boot only: the Falkon mark, its feather catching the light. Containers use content-shaped skeletons. */
export function LoadingMark({
  label = "Loading Product context",
}: {
  label?: string;
}) {
  return (
    <div
      className="flex min-h-[180px] w-full flex-1 items-center justify-center self-stretch p-8 text-foreground [body>&]:min-h-dvh"
      role="status"
      aria-label={label}
    >
      <Mark size={44} loading />
    </div>
  );
}

export function ErrorState({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <div className="flex w-full max-w-[720px] flex-col items-start gap-4 p-6 md:p-8">
      <Notice tone="err" title="Couldn’t load this view.">
        <p>
          {error instanceof TypeError || error instanceof DOMException // no answer, or too late: the browser's own words
            ? "Falkon could not be reached. Check your connection, then try again."
            : error instanceof Error
              ? error.message
              : "Falkon is unavailable. Try again."}
        </p>
      </Notice>
      {retry && (
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}
