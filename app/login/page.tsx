"use client";

import { useActionState } from "react";
import { login } from "@/app/actions";

export default function LoginPage() {
  const [state, action, pending] = useActionState(login, {});
  return (
    <main className="container py-5" style={{ maxWidth: "28rem" }}>
      <h1 className="mb-3">Log in</h1>
      <p className="text-secondary">No password: pick a username. A new name creates a new user.</p>
      <form action={action}>
        <input name="username" className="form-control mb-3" placeholder="Username" required autoFocus />
        <button type="submit" className="btn btn-primary w-100" disabled={pending}>
          {pending ? "Logging in…" : "Log in"}
        </button>
      </form>
      {state.error && <div className="alert alert-danger mt-3">{state.error}</div>}
    </main>
  );
}
