"use client";
import { useEffect, useState, type FormEvent } from "react";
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
  return <main className="mx-auto max-w-sm p-6"><h1 className="text-xl">{register ? "Create beta account" : "Sign in to Falkon"}</h1>
    <form onSubmit={submit} className="my-5 grid gap-3">
      <label>Email<input className="block w-full border p-2" required name="email" type="email" autoComplete="email" /></label>
      <label>Password<input className="block w-full border p-2" required minLength={8} maxLength={128} name="password" type="password" autoComplete={register ? "new-password" : "current-password"} /></label>
      <button disabled={busy} className="border p-2">{register ? "Create account" : "Sign in"}</button>
    </form><p role="status">{message}</p><button onClick={() => { setRegister(!register); setMessage(""); }}>{register ? "Use an existing account" : "Create account"}</button>
  </main>;
}
