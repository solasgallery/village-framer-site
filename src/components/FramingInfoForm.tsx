"use client";
import { FormEvent, useState } from "react";
import { isOffline, offlineMessage, unconfirmedMessage } from "@/lib/formErrors";
import { business } from "@/lib/site";

/**
 * The one form on /framing-info. Posts to /api/framing-info (Brevo list 38 + notification to Cherie).
 * The server owns the question labels and the list; this sends only the answers.
 */
export default function FramingInfoForm() {
  const [busy, setBusy] = useState(false),
    [sent, setSent] = useState(false),
    [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (isOffline()) {
      setError(offlineMessage("message"));
      return;
    }
    setBusy(true);
    const data = new FormData(e.currentTarget);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30000);
    try {
      const res = await fetch("/api/framing-info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          name: data.get("firstName"),
          phone: data.get("mobile"),
          email: data.get("email"),
          details: { piece: data.get("piece"), size: data.get("size") },
          message: data.get("message"),
          website: data.get("website"),
        }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result?.success) {
        setError(typeof result?.error === "string" && result.error ? result.error : unconfirmedMessage("message"));
        return;
      }
      setSent(true);
    } catch {
      setError(unconfirmedMessage("message"));
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
  }
  if (sent)
    return (
      <div className="form-success lead-success" role="status">
        <p>Thank you — we&apos;ll be in touch within one business day.</p>
      </div>
    );
  return (
    // method="post": a submit before hydration must never put details in the URL.
    // action: that native submit goes to a route that discards it and says plainly it wasn't sent (G7-02).
    <form className="inquiry-form lead-form" method="post" action="/api/form-fallback" onSubmit={submit}>
      <noscript>
        <p className="form-error">
          This form needs JavaScript. Call {business.phone} or email {business.email} and we’ll take it from there.
        </p>
      </noscript>
      <fieldset disabled={busy}>
        <legend className="sr-only">Your details</legend>
        <label>
          First name
          <input name="firstName" required autoComplete="given-name" maxLength={80} />
        </label>
        <label>
          Mobile
          <input name="mobile" required type="tel" inputMode="tel" autoComplete="tel" maxLength={30} />
        </label>
        <label>
          Email
          <input name="email" required type="email" autoComplete="email" maxLength={254} />
        </label>
        <label>
          What are you framing?
          <input name="piece" maxLength={300} />
        </label>
        <label>
          Roughly how big is it?
          <input name="size" maxLength={300} />
        </label>
        <label>
          Anything you&apos;d like us to know?
          <textarea name="message" rows={4} maxLength={3000} />
        </label>
        <div className="honeypot" aria-hidden="true">
          <label>
            Leave this blank
            <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
        <button className="button button-ink" type="submit">
          {busy ? "Sending…" : "Ask about my piece"}
        </button>
        <p className="form-note">We&apos;ll text and email you about your inquiry. Reply STOP to any text to opt out.</p>
      </fieldset>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
