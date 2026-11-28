import { NextRequest, NextResponse } from "next/server";
import { allow, clientIp, hasCtl } from "@/lib/rateLimit";
import { business } from "@/lib/site";

/**
 * POST /api/framing-info — the form on the /framing-info warm-lead page (staff text the link;
 * the counter QR code opens the same page). Same plumbing as /api/start-framing, minus the photo:
 *  1. Adds/updates the contact on Brevo list 38, with the tag in SOURCE_PAGE. Production only.
 *  2. Emails Cherie (LEADS_TO) every submitted field. This email is the lead: if it fails, the request fails.
 * No customer email and no SMS: staff text the visitor by hand.
 * Inquiry Log: this repo has no log hook, so the tag travels in the email subject/body and on the contact.
 * Anything that is not production (preview / local) prefixes the subject with [PREVIEW TEST] and never touches lists.
 */
export const runtime = "nodejs";
export const maxDuration = 30;

const LEADS_TO = "cherie@solasgallery.com";
const SENDER = { name: "Salado Village Framer", email: "cherie@solasgallery.com" };
/** Brevo list 38 ("web inquiries"), per the warm-lead brief (2026-11-28). Fixed server-side; clients cannot pick a list. */
const LIST_ID = 38;
/** Inquiry Log tag for this page. */
const TAG = "framing / landing";
const PAGE = "saladovillageframer.com/framing-info";
/** Extra questions, fixed here: the client sends only answers under these keys. */
const QUESTIONS = [
  ["piece", "What are you framing?"],
  ["size", "Roughly how big is it?"],
] as const;
const MAX_REQUEST = 20_000;
const RATE = { max: 5, windowMs: 10 * 60_000 }; // per IP; best-effort, in-memory (see src/lib/rateLimit.ts)
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
/** Trimmed string, or null when it is not a string or is longer than `max` (caps are enforced, not silently cut). */
const str = (v: unknown, max: number): string | null =>
  v == null ? "" : typeof v === "string" && v.trim().length <= max ? v.trim() : null;
/** Free text: keep line breaks and tabs, drop other control characters. */
const freeText = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
const esc = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function POST(request: NextRequest) {
  try {
    if (!allow("framing-info", clientIp(request.headers), RATE.max, RATE.windowMs))
      return NextResponse.json(
        { error: `Too many requests from this connection. Please wait a few minutes or call ${business.phone}.` },
        { status: 429, headers: { "Retry-After": "600" } },
      );
    if (Number(request.headers.get("content-length") || 0) > MAX_REQUEST) return fail("That request is too large.", 413);
    const raw = await request.text().catch(() => "");
    if (raw.length > MAX_REQUEST) return fail("That request is too large.", 413);
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail("Please send a valid request.");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Please send a valid request.");
    if (body.website) return NextResponse.json({ success: true }); // honeypot

    const nameRaw = str(body.name, 80);
    const emailRaw = str(body.email, 254);
    const phone = str(body.phone, 30);
    const messageRaw = str(body.message, 3000);
    if (nameRaw === null || emailRaw === null || phone === null || messageRaw === null)
      return fail("One of your answers is too long. Please shorten it and try again.");
    if (hasCtl(nameRaw) || hasCtl(emailRaw) || hasCtl(phone)) return fail("Please remove line breaks from your name, email and phone.");
    const name = nameRaw;
    const email = emailRaw.toLowerCase();
    const message = freeText(messageRaw);
    if (!name) return fail("Please enter your first name.");
    if (!/^[^\s@<>",;:()\[\]\\]+@[^\s@<>",;:()\[\]\\]+\.[^\s@<>",;:()\[\]\\]+$/.test(email)) return fail("Please enter a valid email address.");
    const digits = phone.replace(/\D/g, "");
    if (!(digits.length === 10 || (digits.length === 11 && digits.startsWith("1"))))
      return fail("Please enter a 10-digit mobile number.");
    const sms = digits.length === 10 ? "+1" + digits : "+" + digits;

    const details = body.details;
    if (details !== undefined && (details === null || typeof details !== "object" || Array.isArray(details)))
      return fail("Please send a valid request.");
    const given = (details || {}) as Record<string, unknown>;
    const answers: [string, string][] = [];
    for (const [key, label] of QUESTIONS) {
      const v = str(given[key], 300);
      if (v === null) return fail("One of your answers is too long. Please shorten it and try again.");
      if (hasCtl(v)) return fail("Please send a valid request.");
      answers.push([label, v]);
    }

    const testMode = process.env.VERCEL_ENV !== "production";
    // Test hook for local/preview curl tests: validate everything, send nothing. Never active in production.
    if (testMode && process.env.SVF_DRY_RUN === "1") return NextResponse.json({ success: true, testMode, dryRun: true });

    const apiKey = process.env.BREVO_API_KEY;
    if (!apiKey) return fail(`Online requests are temporarily unavailable. Please call ${business.phone}.`, 503);
    const headers = { accept: "application/json", "content-type": "application/json", "api-key": apiKey };

    // ---- 1) Brevo contact on list 38. Runs before the notification so the email can say what happened.
    // A failed list add never fails the request: the notification is the lead.
    let list: "preview" | "added" | "failed" = "preview";
    if (!testMode) {
      list = "failed";
      const save = (attributes: Record<string, string>) =>
        fetch("https://api.brevo.com/v3/contacts", {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify({ email, attributes, listIds: [LIST_ID], updateEnabled: true }),
        });
      try {
        // First name only is asked, so LASTNAME is never sent (an existing last name is kept).
        const attributes: Record<string, string> = { FIRSTNAME: name, SMS: sms, SOURCE_PAGE: TAG };
        let r = await save(attributes);
        if (!r.ok && r.status === 400) {
          // A phone already on another contact (shared household number) or rejected by Brevo is not a
          // reason to lose the contact: save it without SMS. The mobile still reaches Cherie below.
          const { SMS: _sms, ...withoutSms } = attributes;
          void _sms;
          r = await save(withoutSms);
        }
        if (r.ok) list = "added";
        else console.error("framing-info list add failed:", r.status, await r.text().catch(() => ""));
      } catch {
        console.error("framing-info list add errored");
      }
    }
    const listNote = {
      preview: "would be added in production (preview: not added)",
      added: `added to Brevo list ${LIST_ID}`,
      failed: `NOT saved to Brevo list ${LIST_ID}; please add by hand`,
    }[list];

    // ---- 2) notification to Cherie: every field, answered or not.
    const rows: [string, string][] = [
      ["First name", name],
      ["Mobile", phone],
      ["Email", email],
      ...answers,
      ["Anything you'd like us to know?", message],
      ["Tag", TAG],
      ["Page", PAGE],
      ["Brevo", listNote],
    ];
    const table = rows
      .map(
        ([k, v]) =>
          `<tr><th style="text-align:left;vertical-align:top;padding:10px;border-bottom:1px solid #ddd">${esc(k)}</th><td style="padding:10px;border-bottom:1px solid #ddd;white-space:pre-wrap">${esc(v) || "—"}</td></tr>`,
      )
      .join("");
    const prefix = testMode ? "[PREVIEW TEST] " : "";
    const notifyRes = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        sender: SENDER,
        to: [{ email: LEADS_TO, name: "Cherie Flanagan" }],
        replyTo: { email, name: name.replace(/["<>]/g, "") },
        subject: `${prefix}New framing inquiry: ${name} (${TAG})`,
        htmlContent: `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;padding:32px;color:#202b2a"><h1 style="font-family:Georgia,serif">${prefix}A new framing inquiry</h1><table style="width:100%;border-collapse:collapse">${table}</table><p style="font-size:12px">Sent from ${PAGE}. Reply to this email to reach the customer.</p></div>`,
      }),
    });
    if (!notifyRes.ok) {
      console.error("framing-info notification failed:", notifyRes.status, await notifyRes.text().catch(() => ""));
      return fail(`We could not confirm delivery. Please call ${business.phone} before resending.`, 502);
    }
    return NextResponse.json({ success: true, testMode, list });
  } catch (e) {
    console.error("framing-info failed", e instanceof Error ? e.message : "");
    return fail(`We could not confirm delivery. Please call ${business.phone} or try again later.`, 502);
  }
}
