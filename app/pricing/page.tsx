'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Shield } from 'lucide-react';
import PricingSection from '@/components/billing/PricingSection';

export default function PricingPage() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-xl sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-semibold text-slate-300 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Home</span>
          </Link>

          <Link href="/" className="flex items-center gap-2">
            <img
              src="/icon.png"
              alt="GrindBoard"
              className="w-7 h-7 rounded-lg border border-slate-800 object-cover"
            />
            <span className="font-bold text-white tracking-tight">GrindBoard Pricing</span>
          </Link>

          <Link
            href="/dashboard"
            className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-sky-400 transition-colors"
          >
            Dashboard
          </Link>
        </div>
      </header>

      <section className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-8">
        <div className="text-center max-w-2xl mx-auto space-y-3">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-500/10 border border-sky-400/25 text-sky-300 text-xs font-semibold">
            <Shield className="w-3.5 h-3.5" />
            Prepaid Focus Passes · Zero Auto-Renewal Surprises
          </span>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            Unlock Full Cloud Sync &amp; All-Time Focus History
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            Local creation stays unlimited for everyone. Upgrade when you want multi-device cloud sync across Notes &amp; Roadmaps, deep analytics windows, custom alarms, and all 22+ companion skins.
          </p>
        </div>

        <PricingSection />
      </section>

      <footer className="border-t border-slate-800/80 bg-slate-950 py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
          <span>GrindBoard · Prepaid SaaS Passes (INR &amp; USD)</span>
          <div className="flex items-center gap-4">
            <Link href="/terms" className="hover:text-white transition-colors">
              Terms
            </Link>
            <Link href="/privacy" className="hover:text-white transition-colors">
              Privacy
            </Link>
            <Link href="/refund" className="hover:text-white transition-colors">
              Refund Policy
            </Link>
          </div>
        </div>
      </footer>
    </main>
  );
}
