'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Sparkles, X } from 'lucide-react';
import { isDemoSessionActive } from '@/lib/demoSession';
import {
  OFFER_DISMISS_PREFIX,
  formatCurrencyAmount,
  formatOfferCountdownParts,
  getDurationPriceBreakdown,
  getPrimaryDiscountedDuration,
  getTierRank,
  isSpotlightStrictlyLive,
  isUserEligibleForOfferWidget,
} from '@/lib/billingClient';
import { useBillingStore } from '@/store/billingStore';
import { useDashboardStore } from '@/store/dashboardStore';

export default function FloatingOfferWidget({
  isDashboardReady,
}: {
  isDashboardReady: boolean;
}) {
  const plans = useBillingStore((s) => s.plans);
  const spotlight = useBillingStore((s) => s.spotlight);
  const canCheckout = useBillingStore((s) => s.billingMode.canCheckout);
  const serverClockOffsetMs = useBillingStore((s) => s.serverClockOffsetMs);
  const userEntitlement = useBillingStore((s) => s.userEntitlement);
  const isUpgradeModalOpen = useBillingStore((s) => s.isUpgradeModalOpen);
  const openUpgradeModal = useBillingStore((s) => s.openUpgradeModal);
  const expireOfferLocally = useBillingStore((s) => s.expireOfferLocally);

  const isDemoMode = useDashboardStore((s) => s.isDemoMode);
  const isTourOpen = useDashboardStore((s) => s.isTourOpen);
  const isSettingsOpen = useDashboardStore((s) => s.isSettingsOpen);
  const isNotesOpen = useDashboardStore((s) => s.isNotesOpen);
  const isPlansOpen = useDashboardStore((s) => s.isPlansOpen);
  const isDayStartModalOpen = useDashboardStore((s) => s.isDayStartModalOpen);
  const isGrindBotOpen = useDashboardStore((s) => s.isGrindBotOpen);
  const isStatsOpen = useDashboardStore((s) => s.isStatsOpen);
  const isTasksModalOpen = useDashboardStore((s) => s.isTasksModalOpen);
  const isTimetableModalOpen = useDashboardStore((s) => s.isTimetableModalOpen);
  const isLeaderboardModalOpen = useDashboardStore((s) => s.isLeaderboardModalOpen);
  const isNewsOpen = useDashboardStore((s) => s.isNewsOpen);
  const isTaskManagerOpen = useDashboardStore((s) => s.isTaskManagerOpen);
  const isCalendarOpen = useDashboardStore((s) => s.isCalendarOpen);
  const isPanicHidden = useDashboardStore((s) => s.isPanicHidden);

  const [dismissedLocally, setDismissedLocally] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now() + serverClockOffsetMs);

  const campaignId = spotlight?.offerCampaignId || null;

  useEffect(() => {
    setImgFailed(false);
    if (!campaignId || typeof window === 'undefined') {
      setDismissedLocally(false);
      return;
    }
    try {
      setDismissedLocally(window.localStorage.getItem(`${OFFER_DISMISS_PREFIX}${campaignId}`) === '1');
    } catch {
      setDismissedLocally(false);
    }
  }, [campaignId, spotlight?.offerBannerPngUrl]);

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

  const targetPlanId = spotlight?.offerTargetPlan || 'pro';
  const targetPlanConfig = useMemo(
    () => plans.find((p) => p.planId === targetPlanId),
    [plans, targetPlanId],
  );

  const offerLive = isSpotlightStrictlyLive(spotlight, plans, nowMs);
  const primaryDuration = useMemo(
    () => getPrimaryDiscountedDuration(targetPlanConfig, 'INR', nowMs),
    [targetPlanConfig, nowMs],
  );
  const currencyForTease: 'INR' | 'USD' = useMemo(() => {
    if (!targetPlanConfig || !primaryDuration) return 'INR';
    const inrCheck = getDurationPriceBreakdown(targetPlanConfig, primaryDuration, 'INR', nowMs);
    if (inrCheck.hasValidOffer) return 'INR';
    return 'USD';
  }, [targetPlanConfig, primaryDuration, nowMs]);

  const priceTease = useMemo(() => {
    if (!targetPlanConfig || !primaryDuration) return null;
    return getDurationPriceBreakdown(targetPlanConfig, primaryDuration, currencyForTease, nowMs);
  }, [targetPlanConfig, primaryDuration, currencyForTease, nowMs]);

  const countdown = spotlight?.offerEndsAt
    ? formatOfferCountdownParts(spotlight.offerEndsAt, nowMs)
    : null;

  const isOnAdminRoute =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/admin');

  const anyBlockingModalOpen =
    isUpgradeModalOpen ||
    isSettingsOpen ||
    isNotesOpen ||
    isPlansOpen ||
    isTourOpen ||
    isDayStartModalOpen ||
    isGrindBotOpen ||
    isStatsOpen ||
    isTasksModalOpen ||
    isTimetableModalOpen ||
    isLeaderboardModalOpen ||
    isNewsOpen ||
    isTaskManagerOpen ||
    isCalendarOpen ||
    isPanicHidden ||
    isOnAdminRoute;

  const eligible =
    Boolean(spotlight && campaignId && targetPlanConfig && primaryDuration && priceTease?.hasValidOffer) &&
    offerLive &&
    Boolean(countdown && !countdown.expired) &&
    isUserEligibleForOfferWidget(userEntitlement, targetPlanId);

  if (
    !isDashboardReady ||
    !canCheckout ||
    isDemoMode ||
    isDemoSessionActive() ||
    dismissedLocally ||
    anyBlockingModalOpen ||
    !eligible ||
    !spotlight ||
    !campaignId ||
    !priceTease ||
    !countdown
  ) {
    return null;
  }

  const isPlusUpgradingToPro =
    getTierRank(userEntitlement.effectivePlan) === 1 && targetPlanId === 'pro';

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      window.localStorage.setItem(`${OFFER_DISMISS_PREFIX}${campaignId}`, '1');
    } catch {
      // Ignore storage failures safely
    }
    setDismissedLocally(true);
  };

  const handleOpenOffer = () => {
    openUpgradeModal(targetPlanId, primaryDuration || '1m');
  };

  return (
    <div
      data-overlay-interactive="true"
      role="button"
      tabIndex={0}
      onClick={handleOpenOffer}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleOpenOffer();
        }
      }}
      aria-label={`View active ${targetPlanId} offer`}
      className="fixed top-[54px] left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:top-4 sm:right-4 z-[9550] w-[calc(100vw-24px)] max-w-[292px] sm:max-w-[276px] rounded-2xl bg-slate-950/95 border border-emerald-400/30 hover:border-emerald-400/60 px-3 py-2.5 text-white cursor-pointer transition-colors select-none"
    >
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss offer"
        className="absolute top-1.5 right-1.5 p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>

      <div className="flex items-center gap-2.5 pr-5 min-w-0">
        {spotlight.offerBannerPngUrl && !imgFailed ? (
          <img
            src={spotlight.offerBannerPngUrl}
            alt={spotlight.offerLabel || 'Offer'}
            onError={() => setImgFailed(true)}
            className="w-10 h-10 shrink-0 bg-transparent object-contain"
          />
        ) : (
          <div className="w-9 h-9 shrink-0 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
            <Sparkles className="w-4 h-4" />
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="px-1.5 py-0.5 rounded bg-emerald-400/15 border border-emerald-400/30 text-emerald-300 text-[9px] font-bold uppercase tracking-wider truncate max-w-[110px]">
              {spotlight.offerLabel || 'Limited Offer'}
            </span>
            <span className="text-[11px] font-extrabold text-sky-300 tabular-nums shrink-0">
              {priceTease.discountPct}% Off
            </span>
          </div>

          <div className="text-xs font-bold text-white truncate">
            {isPlusUpgradingToPro
              ? `Upgrade to Pro · ${priceTease.discountPct}% Off`
              : spotlight.offerHeadline || `${targetPlanConfig?.displayName} · ${priceTease.discountPct}% Off`}
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-baseline gap-1.5 tabular-nums">
              <span className="font-extrabold text-white">
                {formatCurrencyAmount(priceTease.effectivePrice, currencyForTease)}
              </span>
              <span className="text-[10px] text-slate-500 line-through">
                {formatCurrencyAmount(priceTease.basePrice, currencyForTease)}
              </span>
            </div>

            <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold tabular-nums text-emerald-300 shrink-0">
              <Clock className="w-2.5 h-2.5 text-emerald-400" />
              <span>{countdown.under24h ? countdown.hms : `Ends in ${countdown.compact}`}</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
