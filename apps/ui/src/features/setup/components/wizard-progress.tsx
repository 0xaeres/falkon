import { cn } from "@/lib/utils";
import { steps } from "../lib/wizard-content";

/** "Step 2 of 4" and the steps' names; on a phone only the current name, on one line. An edit has just the last two. */
export function WizardProgress({ step, first }: { step: number; first: number }) {
  const names = steps.slice(first);
  return (
    <div className="flex items-center gap-4 text-[0.8125rem] text-muted-foreground">
      <span className="whitespace-nowrap">
        Step {step - first + 1} of {names.length}
      </span>
      <ol aria-label="Setup steps" className="flex gap-4">
        {names.map((name, index) => (
          <li
            key={name}
            aria-current={index === step - first ? "step" : undefined}
            className={cn(index === step - first ? "font-medium text-foreground" : "max-sm:sr-only")}
          >
            {name}
          </li>
        ))}
      </ol>
    </div>
  );
}
