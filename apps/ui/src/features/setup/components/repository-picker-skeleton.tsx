import { Skeleton } from "@/components/ui/skeleton";

/** List-shaped placeholder while the code host lists repositories. */
export function RepositoryPickerSkeleton() {
  return (
    <div role="status" className="grid gap-4">
      <p className="text-[0.8125rem] text-muted-foreground">Asking the code host which repositories this token can see…</p>
      {[11, 9, 13, 10].map((width, index) => (
        <div key={index} className="flex items-center gap-4 py-1" aria-hidden="true">
          <Skeleton className="size-5" />
          <div className="grid gap-2">
            <Skeleton className="h-3.5" style={{ width: `${width}rem` }} />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}
