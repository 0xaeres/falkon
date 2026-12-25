"use client";

import { Skeleton } from "@/components/ui/skeleton";

/** Same frame as the loaded page: the sentence, its detail, the next step, the repository rows. */
export function StatusSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-[45rem] content-start gap-12 px-4 pt-8 pb-24 md:px-6 md:pt-16">
      <div role="status" aria-label="Loading status" className="grid justify-items-start gap-6">
        <div className="grid w-full gap-3">
          <Skeleton className="h-8 w-3/4 max-w-sm" />
          <Skeleton className="h-5 w-full max-w-lg" />
        </div>
        <Skeleton className="h-10 w-40" />
      </div>
      <div className="divide-y">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex items-center gap-6 py-4">
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-32" />
            </div>
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="hidden h-3.5 w-20 sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
