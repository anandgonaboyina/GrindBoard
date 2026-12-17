import Link from 'next/link';
import { ArrowLeft, FileText } from 'lucide-react';

export const metadata = {
  title: 'Terms of Service | GrindBoard',
  description: 'Terms and conditions for using GrindBoard Web and GrindBoard Wallpaper Desktop.',
};

export default function TermsPage() {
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
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold text-white tracking-tight">Terms of Service</h1>
              <p className="text-xs text-slate-400">Effective Date: December 16, 2026 · GrindBoard</p>
            </div>
          </div>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">1. Service Description</h2>
            <p>
              GrindBoard (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;) provides a cloud-synced productivity workspace, live focus accountability dashboard, and companion Windows desktop wallpaper application (&ldquo;GrindBoard Wallpaper&rdquo;).
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">2. Accounts &amp; Acceptable Use</h2>
            <p>
              You are responsible for safeguarding your account credentials and ensuring that all Notes, Roadmaps, aliases, avatars, and uploaded media comply with applicable laws. Abusive automation, unauthorized scraping, or tampering with billing endpoints is strictly prohibited.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">3. One-Time Prepaid Passes</h2>
            <p>
              Paid tiers (<strong>Plus</strong> and <strong>Pro</strong>) are sold strictly as <strong>One-Time Prepaid Passes</strong> (1 Month, 6 Months, 1 Year, or Lifetime) with zero automatic charges or recurring billing. Until automated online checkout opens, passes are purchased via Direct UPI payment in INR (₹) and activated manually once your payment screenshot and UTR ID are verified via email. Every pass expires cleanly at the end of its prepaid period while your stored Notes, Roadmaps, and focus history remain safely preserved.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">4. Workspace Reset &amp; Deletion</h2>
            <p>
              Resetting workspace data removes Notes, Roadmaps, tasks, and preferences while keeping your login credentials and active prepaid pass intact. Deleting your account permanently removes personal profile records and disassociates audit billing records.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
            <h2 className="text-base font-bold text-white">5. Contact</h2>
            <p>
              For legal or billing questions, contact us at{' '}
              <a href="mailto:anandgonaboyina@gmail.com" className="text-sky-400 hover:underline">
                anandgonaboyina@gmail.com
              </a>{' '}
              or via{' '}
              <a
                href="https://github.com/anandgonaboyina"
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-400 hover:underline"
              >
                github.com/anandgonaboyina
              </a>
              .
            </p>
          </section>
        </article>
      </div>
    </main>
  );
}
