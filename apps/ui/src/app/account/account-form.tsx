"use client";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { CalmPage } from "@/components/ui/calm";
import { Input } from "@/components/ui/input";
import { firstQuestion } from "@/features/chat/lib/first-question";

export default function Account() {
  const [register, setRegister] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // Whoever signs in next, also after a session ran out: a question left waiting in this browser is not theirs.
  useEffect(() => firstQuestion.clear(), []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    try {
      const res = await fetch("/api/auth/" + (register ? "register" : "sign-in/email"), {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fields),
      });
      if (!res.ok) { setMessage(register ? "Registration failed. Check your account details." : "Sign-in failed. Check your email and password."); return; }
      if (register) { setRegister(false); setMessage("Account created. Sign in to continue."); }
      else {
        // Again: a tab still open could have put one back while this page was shown.
        firstQuestion.clear();
        window.location.assign("/");
      }
    } catch { setMessage("Account service unavailable. Try again."); }
    finally { setBusy(false); }
  }
  return (
    <CalmPage
      title={register ? "Create beta account" : "Sign in to Falkon"}
      sentence={register ? "Pick an email and a password of at least 8 characters." : "Ask questions about a codebase and see the lines that answer them."}
    >
      <form onSubmit={submit} className="grid gap-4">
        <label className="grid gap-1.5 text-sm font-medium">
          Email
          <Input required name="email" type="email" autoComplete="email" />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Password
          <Input required minLength={8} maxLength={128} name="password" type="password" autoComplete={register ? "new-password" : "current-password"} />
        </label>
        <Button type="submit" disabled={busy} className="mt-1">
          {register ? "Create account" : "Sign in"}
        </Button>
      </form>
      <div className="grid justify-items-start gap-2">
        <p role="status" className="text-[0.9375rem] leading-6 empty:hidden">
          {message}
        </p>
        <Button variant="link" className="h-auto p-0 text-foreground underline" onClick={() => { setRegister(!register); setMessage(""); }}>
          {register ? "Use an existing account" : "Create account"}
        </Button>
      </div>
    </CalmPage>
  );
}
