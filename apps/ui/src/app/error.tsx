"use client";
import Link from "next/link";
import { CalmPage } from "@/components/ui/calm";
import { Button } from "@/components/ui/button";

/** The raw message is for the server log; its reference is what an engineer looks it up by. */
export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <CalmPage title="This page stopped working" sentence="Something went wrong while showing it. Try again, or go back to Ask.">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => retry()}>Try again</Button>
        <Button asChild variant="ghost">
          <Link href="/">Back to Ask</Link>
        </Button>
      </div>
      {error.digest && (
        <p className="text-[0.8125rem] text-muted-foreground [overflow-wrap:anywhere]">
          If it keeps happening, give whoever runs Falkon this reference: <code className="select-all">{error.digest}</code>
        </p>
      )}
    </CalmPage>
  );
}
