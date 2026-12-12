"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";

export const BETA_NOTICE =
  "Beta notice. During this beta, the messages you send and the answers Falkon gives are recorded and kept for 30 days so the Falkon team can review and improve answer quality. Only authorised beta reviewers can read them. Do not enter passwords, keys or other secrets, or anything you are not allowed to share. By continuing you agree to this.";

/** Blocks the workspace until the tester accepts; the API refuses new chats and messages until then. */
export function BetaNoticeDialog() {
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function accept() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/beta/notice", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      if (!res.ok) throw new Error();
      setOpen(false);
    } catch {
      setError("Couldn’t record your acceptance. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Beta notice</DialogTitle>
          <DialogDescription>{BETA_NOTICE}</DialogDescription>
        </DialogHeader>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button onClick={() => void accept()} disabled={busy}>
            {busy && <Spinner />}Accept
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
