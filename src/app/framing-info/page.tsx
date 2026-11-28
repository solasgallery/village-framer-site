import type { Metadata } from "next";
import Link from "next/link";
import FramingInfoForm from "@/components/FramingInfoForm";
import { START } from "@/lib/site";

// Warm-lead page: staff text this link to visitors who ask about framing; the counter QR opens it too.
// Copy is final (Tim, 2026-11-28): do not edit. Not for search. No Nav/Footer (BARE_PATHS).
export const metadata: Metadata = {
  title: { absolute: "Preserve what you already love | Salado Village Framer" },
  description: "Every piece is framed here in our Salado shop.",
  alternates: { canonical: "/framing-info" },
  robots: { index: false, follow: false },
};

export default function FramingInfo() {
  return (
    <section className="lead-page">
      <Link href="/" className="lead-logo" aria-label="Salado Village Framer home">
        <img src="/brand/village-framer-logo.svg" alt="Salado Village Framer" width="178" height="76" />
      </Link>
      <h1>Preserve what you already love</h1>
      <p>
        Bring us the things that matter — the photograph, the jersey, the letter, the artwork — and we will help you
        choose a frame that protects them and suits the room they live in. Every piece is framed here in our Salado
        shop.
      </p>
      <p>
        Tell us what you are framing and we will text you within one business day with first thoughts and a time to
        come in. When you are ready to start a specific piece, you can also send us a photo of it through our Start
        Framing page.
      </p>
      <FramingInfoForm />
      <p className="lead-secondary">
        <Link href={START} className="text-link">
          Ready now? Start Framing →
        </Link>
      </p>
    </section>
  );
}
