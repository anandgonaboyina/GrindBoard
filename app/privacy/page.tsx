import Link from 'next/link';
import { ArrowLeft, Lock } from 'lucide-react';

export const metadata = {
  title: 'Privacy Policy | GrindBoard',
  description: 'How GrindBoard collects, stores, and protects user data.',
};

export default function PrivacyPage() {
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
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-400">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold text-white tracking-tight">Privacy Policy</h1>
              <p className="text-xs text-slate-400">Effective Date: December 16, 2026 · GrindBoard</p>
            </div>
          </div>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">1. Data We Collect</h2>
            <p>
              We collect only the information needed to operate your focus workspace: account credentials (username, email, hashed password), workspace items you explicitly choose to sync (tasks, timetables, pinned Notes, pinned Roadmaps, focus history, settings), and payment order references when purchasing a prepaid pass.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">2. Local-First Storage &amp; Demo Mode</h2>
            <p>
              Notes and Roadmaps exceeding your cloud sync quota remain strictly on your local device. Visitors using Live Demo Mode operate inside an isolated client session with zero data written to GrindBoard cloud servers.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">3. Payments &amp; Security</h2>
            <p>
              Direct UPI pass activations only require payment verification details (such as your UTR transaction ID and screenshot sent to our support email). When automated checkout is enabled, card, UPI, and online payment details are processed securely through PCI-DSS compliant payment partners (Razorpay). GrindBoard never stores raw card numbers or UPI PINs on its servers.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">4. Data Deletion &amp; Retention</h2>
            <p>
              You may permanently delete your account anytime inside Settings → Profile → Delete Account. Account deletion immediately cascades across all workspace collections, friendships, and groups while retaining only anonymized transaction audit records required by tax/accounting laws.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">5. Privacy Contact</h2>
            <p>
              Questions or data removal requests can be directed to{' '}
              <a href="mailto:anandgonaboyina@gmail.com" className="text-sky-400 hover:underline">
                anandgonaboyina@gmail.com
              </a>
              .
            </p>
          </section>
        </article>
      </div>
    </main>
  );
}
