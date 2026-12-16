'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, Clock, Copy, EyeOff, Sparkles, Tag, X } from 'lucide-react';
import { isDemoSessionActive } from '@/lib/demoSession';
import { useBillingStore } from '@/store/billingStore';
import { useDashboardStore } from '@/store/dashboardStore';

const DISMISS_PREFIX = 'grindboard_dismissed_offer_';

function formatCountdown(endsAtIso: string | null): string {
  if (!endsAtIso) return 'Limited Time';
  const diffMs = Math.max(0, new Date(endsAtIso).getTime() - Date.now());
  if (diffMs === 0) return 'Ending soon';
  const totalSecs = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSecs / 86400);
  const hrs = Math.floor((totalSecs % 86400) / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  if (days > 0) return `${String(days).padStart(2, '0')}d ${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
  return `${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

export default function OfferSpotlightModal({ isDashboardReady }: { isDashboardReady: boolean }) {
  const spotlight = useBillingStore((s) => s.spotlight);
  const userEntitlement = useBillingStore((s) => s.userEntitlement);
  const openUpgradeModal = useBillingStore((s) => s.openUpgradeModal);
  const isDemoMode = useDashboardStore((s) => s.isDemoMode);
  const isTourOpen = useDashboardStore((s) => s.isTourOpen);

  const [dismissedLocally, setDismissedLocally] = useState(false);
  const [countdownText, setCountdownText] = useState('');
  const [forcePreview, setForcePreview] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  const campaignId = spotlight?.offerCampaignId || null;

  useEffect(() => {
    const onPreview = () => {
      setDismissedLocally(false);
      setForcePreview(true);
    };
    window.addEventListener('grindboard-preview-offer', onPreview);
    return () => window.removeEventListener('grindboard-preview-offer', onPreview);
  }, []);

  useEffect(() => {
    if (!campaignId || typeof window === 'undefined') {
      setDismissedLocally(false);
      return;
    }
    try {
      setDismissedLocally(window.localStorage.getItem(`${DISMISS_PREFIX}${campaignId}`) === '1');
    } catch {
      setDismissedLocally(false);
    }
  }, [campaignId]);

  useEffect(() => {
    if (!spotlight?.offerEndsAt) {
      setCountdownText('Limited Time');
      return;
    }
    const update = () => setCountdownText(formatCountdown(spotlight.offerEndsAt));
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [spotlight?.offerEndsAt]);

  const isExpired =
    Boolean(spotlight?.offerEndsAt) &&
    new Date(spotlight!.offerEndsAt!).getTime() <= Date.now();

  const shouldRender =
    isDashboardReady &&
    !isTourOpen &&
    !isDemoMode &&
    !isDemoSessionActive() &&
    userEntitlement.authenticated &&
    Boolean(spotlight && campaignId) &&
    !isExpired &&
    (forcePreview ||
      (!dismissedLocally &&
        userEntitlement.effectivePlan !== 'pro' &&
        !userEntitlement.isLifetime));

  if (!shouldRender || typeof document === 'undefined' || !spotlight || !campaignId) {
    return null;
  }

  const markDismissedOnce = () => {
    try {
      window.localStorage.setItem(`${DISMISS_PREFIX}${campaignId}`, '1');
    } catch {
      // Ignore storage error
    }
    setForcePreview(false);
    setDismissedLocally(true);
  };

  const handleOpenOfferCheckout = () => {
    markDismissedOnce();
    openUpgradeModal(spotlight.offerTargetPlan);
  };

  return createPortal(
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[10068] bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label="Special Offer Spotlight"
      onClick={markDismissedOnce}
    >
      <div
        data-overlay-interactive="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md rounded-3xl bg-slate-900/95 border border-slate-800 p-5 sm:p-6 shadow-[0_24px_80px_rgba(0,0,0,0.85)] text-white flex flex-col items-center text-center overflow-hidden"
      >
        <div
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-48 rounded-full bg-sky-500/20 blur-3xl"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={markDismissedOnce}
          aria-label="Close offer spotlight"
          className="absolute top-3.5 right-3.5 p-2 rounded-xl bg-slate-950/80 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer z-10"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Transparent PNG Showcase (or crisp fallback emblem so offer always shows visibly) */}
        {spotlight.offerBannerPngUrl ? (
          <button
            type="button"
            onClick={handleOpenOfferCheckout}
            className="relative z-10 mb-3 bg-transparent p-0 border-0 cursor-pointer group focus:outline-none"
            title="Click to view offer details"
          >
            <img
              src={spotlight.offerBannerPngUrl}
              alt={spotlight.offerHeadline}
              className="max-h-44 w-auto max-w-full bg-transparent object-contain drop-shadow-[0_14px_34px_rgba(56,189,248,0.28)] transition-transform duration-300 group-hover:scale-[1.03]"
            />
          </button>
        ) : (
          <div className="relative z-10 mb-3 w-14 h-14 rounded-2xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.25)]">
            <Sparkles className="w-7 h-7" />
          </div>
        )}

        <div className="relative z-10 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/35 text-amber-300 text-[11px] font-bold uppercase tracking-wider mb-2.5">
          <Sparkles className="w-3.5 h-3.5" />
          <span>{spotlight.offerLabel}</span>
        </div>

        <h3 className="relative z-10 text-xl font-extrabold tracking-tight text-white">
          {spotlight.offerHeadline}
        </h3>

        <p className="relative z-10 mt-2 text-xs sm:text-sm text-slate-300 leading-relaxed max-w-sm">
          {spotlight.offerSubtext}
        </p>

        <div className="relative z-10 mt-3.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950/90 border border-slate-800 text-xs font-mono font-semibold tabular-nums text-rose-300">
          <Clock className="w-3.5 h-3.5 text-rose-400" />
          <span>Expires Today · {countdownText} left</span>
        </div>

        {spotlight.offerCouponCode && (
          <button
            type="button"
            onClick={() => {
              try {
                navigator.clipboard?.writeText(spotlight.offerCouponCode!);
                setCopiedToken(true);
                setTimeout(() => setCopiedToken(false), 1800);
              } catch {}
            }}
            className="relative z-10 mt-2.5 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-xs font-mono font-bold text-amber-300 cursor-pointer transition-colors"
            title="Click to copy Special Token"
          >
            <Tag className="w-3.5 h-3.5" />
            <span>
              Token: {spotlight.offerCouponCode}
              {spotlight.offerCouponDiscountPercent ? ` (-${spotlight.offerCouponDiscountPercent}%)` : ''}
            </span>
            {copiedToken ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3 h-3 opacity-75" />}
          </button>
        )}

        <div className="relative z-10 mt-5 w-full flex flex-col gap-2">
          <button
            type="button"
            onClick={handleOpenOfferCheckout}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm shadow-[0_0_24px_rgba(56,189,248,0.28)] transition-all cursor-pointer"
          >
            <span>Claim {spotlight.offerTargetPlan.toUpperCase()} Offer</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={markDismissedOnce}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 transition-colors cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" />
            <span>Don&apos;t show again</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
