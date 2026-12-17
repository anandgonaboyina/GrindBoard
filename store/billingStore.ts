'use client';

import { create } from 'zustand';
import { isDemoSessionActive } from '@/lib/demoSession';
import { DEFAULT_MANUAL_SUPPORT_EMAIL } from '@/lib/billingClient';
import type { BillingDurationKey, PlanTierId } from '@/models/PlanConfig';

export interface ClientDurationPrice {
  basePriceInr: number;
  offerPriceInr: number | null;
  basePriceUsd: number;
  offerPriceUsd: number | null;
}

export interface ClientPlanConfig {
  planId: PlanTierId;
  displayName: string;
  tagline: string;
  recommended: boolean;
  maxSyncedNotes: number;
  maxSyncedRoadmaps: number;
  maxItemSizeKb: number;
  analyticsHistoryDays: number;
  allowCloudAudioWallpaper: boolean;
  allowCustomCompanion: boolean;
  durations: Record<BillingDurationKey, ClientDurationPrice>;
  offerActive: boolean;
  offerLabel: string | null;
  offerEndsAt: string | null;
  offerCampaignId: string | null;
  offerHeadline: string | null;
  offerSubtext: string | null;
  offerBannerPngUrl: string | null;
  offerCouponCode?: string | null;
  offerCouponDiscountPercent?: number | null;
  offerTargetPlan: 'plus' | 'pro';
}

export interface ActiveOfferSpotlight {
  offerCampaignId: string;
  offerLabel: string;
  offerHeadline: string;
  offerSubtext: string;
  offerBannerPngUrl: string | null;
  offerEndsAt: string | null;
  offerCouponCode?: string | null;
  offerCouponDiscountPercent?: number | null;
  offerTargetPlan: 'plus' | 'pro';
}

export interface UserEntitlementState {
  authenticated: boolean;
  userId?: string;
  username?: string;
  email?: string;
  isAdmin: boolean;
  effectivePlan: PlanTierId;
  rawPlan: PlanTierId;
  planExpiresAt: string | null;
  isLifetime: boolean;
  isSupporter: boolean;
  customCompanionUrl?: string | null;
  customCompanionPublicId?: string | null;
  syncedNotesCount: number;
  syncedRoadmapsCount: number;
}

const FALLBACK_PLANS: ClientPlanConfig[] = [
  {
    planId: 'free',
    displayName: 'Free',
    tagline: 'Essential solo & global focus workspace.',
    recommended: false,
    maxSyncedNotes: 1,
    maxSyncedRoadmaps: 1,
    maxItemSizeKb: 250,
    analyticsHistoryDays: 30,
    allowCloudAudioWallpaper: false,
    allowCustomCompanion: false,
    durations: {
      '1m': { basePriceInr: 0, offerPriceInr: null, basePriceUsd: 0, offerPriceUsd: null },
      '6m': { basePriceInr: 0, offerPriceInr: null, basePriceUsd: 0, offerPriceUsd: null },
      '12m': { basePriceInr: 0, offerPriceInr: null, basePriceUsd: 0, offerPriceUsd: null },
      lifetime: { basePriceInr: 0, offerPriceInr: null, basePriceUsd: 0, offerPriceUsd: null },
    },
    offerActive: false,
    offerLabel: null,
    offerEndsAt: null,
    offerCampaignId: null,
    offerHeadline: null,
    offerSubtext: null,
    offerBannerPngUrl: null,
    offerTargetPlan: 'pro',
  },
  {
    planId: 'plus',
    displayName: 'Plus',
    tagline: 'Extended cloud slots & 6-month focus insights.',
    recommended: false,
    maxSyncedNotes: 20,
    maxSyncedRoadmaps: 10,
    maxItemSizeKb: 2048,
    analyticsHistoryDays: 180,
    allowCloudAudioWallpaper: false,
    allowCustomCompanion: false,
    durations: {
      '1m': { basePriceInr: 30, offerPriceInr: null, basePriceUsd: 1, offerPriceUsd: null },
      '6m': { basePriceInr: 149, offerPriceInr: null, basePriceUsd: 5, offerPriceUsd: null },
      '12m': { basePriceInr: 249, offerPriceInr: null, basePriceUsd: 9, offerPriceUsd: null },
      lifetime: { basePriceInr: 499, offerPriceInr: null, basePriceUsd: 19, offerPriceUsd: null },
    },
    offerActive: false,
    offerLabel: null,
    offerEndsAt: null,
    offerCampaignId: null,
    offerHeadline: null,
    offerSubtext: null,
    offerBannerPngUrl: null,
    offerTargetPlan: 'plus',
  },
  {
    planId: 'pro',
    displayName: 'Pro',
    tagline: 'Unlimited cloud sync, all-time analytics, and custom PNG companion.',
    recommended: true,
    maxSyncedNotes: -1,
    maxSyncedRoadmaps: -1,
    maxItemSizeKb: 10240,
    analyticsHistoryDays: -1,
    allowCloudAudioWallpaper: true,
    allowCustomCompanion: true,
    durations: {
      '1m': { basePriceInr: 59, offerPriceInr: null, basePriceUsd: 2, offerPriceUsd: null },
      '6m': { basePriceInr: 279, offerPriceInr: null, basePriceUsd: 10, offerPriceUsd: null },
      '12m': { basePriceInr: 499, offerPriceInr: null, basePriceUsd: 18, offerPriceUsd: null },
      lifetime: { basePriceInr: 999, offerPriceInr: null, basePriceUsd: 35, offerPriceUsd: null },
    },
    offerActive: false,
    offerLabel: null,
    offerEndsAt: null,
    offerCampaignId: null,
    offerHeadline: null,
    offerSubtext: null,
    offerBannerPngUrl: null,
    offerTargetPlan: 'pro',
  },
];

interface BillingStoreState {
  plans: ClientPlanConfig[];
  spotlight: ActiveOfferSpotlight | null;
  billingMode: {
    provider: 'mock' | 'razorpay';
    paymentsMode: 'manual' | 'sandbox' | 'live';
    canCheckout: boolean;
    isSandbox: boolean;
    manualSupportEmail: string;
    isTestMode: boolean;
    usdEnabled: boolean;
  };
  serverClockOffsetMs: number;
  userEntitlement: UserEntitlementState;
  loaded: boolean;
  loading: boolean;
  lastFetchedAt: number;
  isUpgradeModalOpen: boolean;
  isRazorpayCheckoutOpen: boolean;
  upgradeModalPlan: 'plus' | 'pro';
  upgradeModalDuration: BillingDurationKey | null;
  fetchBillingPlans: (force?: boolean) => Promise<void>;
  setEntitlement: (partial: Partial<UserEntitlementState>) => void;
  setRazorpayCheckoutOpen: (open: boolean) => void;
  expireOfferLocally: () => void;
  openUpgradeModal: (plan?: 'plus' | 'pro', duration?: BillingDurationKey | null) => void;
  closeUpgradeModal: () => void;
}

let inFlightBillingPromise: Promise<void> | null = null;

export function getServerNowMs(): number {
  const offset = useBillingStore.getState().serverClockOffsetMs || 0;
  return Date.now() + offset;
}

export const useBillingStore = create<BillingStoreState>((set, get) => ({
  plans: FALLBACK_PLANS,
  spotlight: null,
  billingMode: {
    provider: 'razorpay',
    paymentsMode: 'manual',
    canCheckout: false,
    isSandbox: true,
    manualSupportEmail: DEFAULT_MANUAL_SUPPORT_EMAIL,
    isTestMode: false,
    usdEnabled: process.env.NEXT_PUBLIC_ENABLE_USD_CHECKOUT === 'true',
  },
  serverClockOffsetMs: 0,
  userEntitlement: {
    authenticated: false,
    isAdmin: false,
    effectivePlan: 'free',
    rawPlan: 'free',
    planExpiresAt: null,
    isLifetime: false,
    isSupporter: false,
    customCompanionUrl: null,
    customCompanionPublicId: null,
    syncedNotesCount: 0,
    syncedRoadmapsCount: 0,
  },
  loaded: false,
  loading: false,
  lastFetchedAt: 0,
  isUpgradeModalOpen: false,
  isRazorpayCheckoutOpen: false,
  upgradeModalPlan: 'pro',
  upgradeModalDuration: null,

  fetchBillingPlans: async (force = false) => {
    if (typeof window === 'undefined') return;
    // Demo Mode strictly skips all billing & quota network calls
    if (isDemoSessionActive()) return;
    if (inFlightBillingPromise) return inFlightBillingPromise;

    const now = Date.now();
    if (!force && get().loaded && now - get().lastFetchedAt < 10_000) {
      return;
    }

    inFlightBillingPromise = (async () => {
      set({ loading: true });
      try {
        const token = localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token');
        const res = await fetch('/api/billing/plans', {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          const serverNowMs =
            typeof data.serverNowMs === 'number'
              ? data.serverNowMs
              : data.serverNow
                ? new Date(data.serverNow).getTime()
                : NaN;
          const nextOffset = Number.isFinite(serverNowMs) ? serverNowMs - Date.now() : 0;
          const nextEntitlement = data.userEntitlement || get().userEntitlement;
          try {
            if (nextEntitlement?.customCompanionUrl) {
              localStorage.setItem('grindboard_custom_companion_url', nextEntitlement.customCompanionUrl);
            } else {
              localStorage.removeItem('grindboard_custom_companion_url');
            }
          } catch {}
          set({
            plans: Array.isArray(data.plans) && data.plans.length > 0 ? data.plans : FALLBACK_PLANS,
            spotlight: data.spotlight || null,
            billingMode: data.billingMode || get().billingMode,
            serverClockOffsetMs: nextOffset,
            userEntitlement: nextEntitlement,
            loaded: true,
            lastFetchedAt: Date.now(),
          });
        }
      } catch (e) {
        console.warn('Billing plans fetch skipped:', e);
      } finally {
        set({ loading: false });
        inFlightBillingPromise = null;
      }
    })();

    return inFlightBillingPromise;
  },

  setEntitlement: (partial) =>
    set((state) => {
      const merged = { ...state.userEntitlement, ...partial };
      try {
        if (partial.customCompanionUrl !== undefined) {
          if (merged.customCompanionUrl) {
            localStorage.setItem('grindboard_custom_companion_url', merged.customCompanionUrl);
          } else {
            localStorage.removeItem('grindboard_custom_companion_url');
          }
        }
      } catch {}
      return { userEntitlement: merged };
    }),

  setRazorpayCheckoutOpen: (open) => set({ isRazorpayCheckoutOpen: open }),

  expireOfferLocally: () =>
    set((state) => ({
      spotlight: null,
      plans: state.plans.map((p) => ({
        ...p,
        offerActive: false,
        offerLabel: null,
        offerEndsAt: null,
        offerCampaignId: null,
        offerHeadline: null,
        offerSubtext: null,
        offerBannerPngUrl: null,
        offerCouponCode: null,
        offerCouponDiscountPercent: null,
        durations: {
          '1m': { ...p.durations['1m'], offerPriceInr: null, offerPriceUsd: null },
          '6m': { ...p.durations['6m'], offerPriceInr: null, offerPriceUsd: null },
          '12m': { ...p.durations['12m'], offerPriceInr: null, offerPriceUsd: null },
          lifetime: { ...p.durations.lifetime, offerPriceInr: null, offerPriceUsd: null },
        },
      })),
    })),

  openUpgradeModal: (plan = 'pro', duration = null) =>
    set({
      isUpgradeModalOpen: true,
      upgradeModalPlan: plan,
      upgradeModalDuration: duration,
    }),

  closeUpgradeModal: () =>
    set({
      isUpgradeModalOpen: false,
      upgradeModalDuration: null,
    }),
}));

export function getActiveQuotaFromBillingStore(): ClientPlanConfig {
  const { plans, userEntitlement } = useBillingStore.getState();
  return (
    plans.find((p) => p.planId === userEntitlement.effectivePlan) ||
    plans.find((p) => p.planId === 'free') ||
    FALLBACK_PLANS[0]
  );
}
