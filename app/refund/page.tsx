import Link from 'next/link';
import { ArrowLeft, RefreshCcw } from 'lucide-react';

export const metadata = {
  title: 'Cancellation & Refund Policy | GrindBoard',
  description: 'Digital SaaS prepaid pass cancellation and refund guidelines for GrindBoard.',
};

export default function RefundPage() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-200 py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-800">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Home</span>
          </Link>
          <Link href="/pricing" className="text-xs font-semibold text-sky-400 hover:text-sky-300">
            View Pricing
          </Link>
        </div>

        <article className="rounded-3xl bg-slate-900/70 border border-slate-800 p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-400">
              <RefreshCcw className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold text-white tracking-tight">
                Cancellation &amp; Refund Policy
              </h1>
              <p className="text-xs text-slate-400">Effective Date: December 16, 2026 · GrindBoard</p>
            </div>
          </div>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">1. One-Time Prepaid Pass Structure</h2>
            <p>
              All GrindBoard Plus and Pro tiers are strictly <strong>One-Time Prepaid Passes</strong> (1 Month, 6 Months, 1 Year, or Lifetime). Passes do not carry ongoing billing cycles or automatic renewals, so you only pay when you explicitly choose to purchase or extend a pass.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">2. 7-Day Refund Eligibility</h2>
            <p>
              If you purchased a paid GrindBoard pass and experienced a technical issue or accidental duplicate charge, you may request a full refund within <strong>7 calendar days</strong> of the transaction date, provided the pass has not been abused.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">3. Processing Time</h2>
            <p>
              Approved refunds (for manual UPI transfers or automated checkout orders) are initiated within 48 hours and credited back to the original payment method / UPI account within <strong>5–7 business days</strong>, depending on your bank or payment provider.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">4. How to Request a Refund</h2>
            <p>
              Email{' '}
              <a href="mailto:anandgonaboyina@gmail.com" className="text-sky-400 hover:underline">
                anandgonaboyina@gmail.com
              </a>{' '}
              with your registered account username/email and your UPI UTR transaction ID or payment order ID.
            </p>
          </section>
        </article>
      </div>
    </main>
  );
}
