'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, Clock, Copy, EyeOff, Sparkles, Tag, X } from 'lucide-react';
import { isDemoSessionActive } from '@/lib/demoSession';
import {
  formatOfferCountdownParts,
  getPrimaryDiscountedDuration,
  isSpotlightStrictlyLive,
  isUserEligibleForOfferWidget,
} from '@/lib/billingClient';
import { useBillingStore } from '@/store/billingStore';
import { useDashboardStore } from '@/store/dashboardStore';

const DISMISS_PREFIX = 'grindboard_dismissed_offer_';

export default function OfferSpotlightModal({ isDashboardReady }: { isDashboardReady: boolean }) {
  const plans = useBillingStore((s) => s.plans);
  const spotlight = useBillingStore((s) => s.spotlight);
  const serverClockOffsetMs = useBillingStore((s) => s.serverClockOffsetMs);
  const userEntitlement = useBillingStore((s) => s.userEntitlement);
  const openUpgradeModal = useBillingStore((s) => s.openUpgradeModal);
  const expireOfferLocally = useBillingStore((s) => s.expireOfferLocally);
  const isDemoMode = useDashboardStore((s) => s.isDemoMode);
  const isTourOpen = useDashboardStore((s) => s.isTourOpen);

  const [dismissedLocally, setDismissedLocally] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now() + serverClockOffsetMs);
  const [forcePreview, setForcePreview] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const campaignId = spotlight?.offerCampaignId || null;

  useEffect(() => {
    const onPreview = () => {
      setImgFailed(false);
      setDismissedLocally(false);
      setForcePreview(true);
    };
    window.addEventListener('grindboard-preview-offer', onPreview);
    return () => window.removeEventListener('grindboard-preview-offer', onPreview);
  }, []);

  useEffect(() => {
    setImgFailed(false);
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
    setNowMs(Date.now() + serverClockOffsetMs);
    if (!spotlight?.offerEndsAt) return;
    const id = setInterval(() => {
      const adjusted = Date.now() + serverClockOffsetMs;
      setNowMs(adjusted);
      const endsMs = new Date(spotlight.offerEndsAt!).getTime();
      if (Number.isFinite(endsMs) && endsMs <= adjusted) {
        expireOfferLocally();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [serverClockOffsetMs, spotlight?.offerEndsAt, expireOfferLocally]);

  const offerStrictlyLive = isSpotlightStrictlyLive(spotlight, plans, nowMs);
  const countdown = formatOfferCountdownParts(spotlight?.offerEndsAt, nowMs);
  const targetPlan = spotlight?.offerTargetPlan || 'pro';
  const targetPlanConfig = plans.find((p) => p.planId === targetPlan);
  const primaryDuration = getPrimaryDiscountedDuration(targetPlanConfig, 'INR', nowMs);

  const shouldRender =
    isDashboardReady &&
    !isTourOpen &&
    !isDemoMode &&
    !isDemoSessionActive() &&
    userEntitlement.authenticated &&
    Boolean(spotlight && campaignId) &&
    forcePreview &&
    offerStrictlyLive &&
    !countdown.expired &&
    isUserEligibleForOfferWidget(userEntitlement, targetPlan);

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
    openUpgradeModal(targetPlan, primaryDuration || '1m');
  };

  return createPortal(
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[10068] bg-transparent flex items-center justify-center p-4 animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label="Special Offer Spotlight"
      onClick={markDismissedOnce}
    >
      <div
        data-overlay-interactive="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md rounded-3xl bg-slate-900/98 border border-slate-800 ring-1 ring-white/10 p-5 sm:p-6 text-white flex flex-col items-center text-center overflow-hidden"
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
        {spotlight.offerBannerPngUrl && !imgFailed ? (
          <button
            type="button"
            onClick={handleOpenOfferCheckout}
            className="relative z-10 mb-3 bg-transparent p-0 border-0 cursor-pointer group focus:outline-none"
            title="Click to view offer details"
          >
            <img
              src={spotlight.offerBannerPngUrl}
              alt={spotlight.offerHeadline}
              onError={() => setImgFailed(true)}
              className="max-h-44 w-auto max-w-full bg-transparent object-contain transition-transform duration-300 group-hover:scale-[1.03]"
            />
          </button>
        ) : (
          <div className="relative z-10 mb-3 w-14 h-14 rounded-2xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center text-amber-300">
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

        <div className="relative z-10 mt-3.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950/90 border border-slate-800 text-xs font-mono font-semibold tabular-nums text-emerald-300">
          <Clock className="w-3.5 h-3.5 text-emerald-400" />
          <span>Ends in {countdown.verbose}</span>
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
