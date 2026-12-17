'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Crown, X } from 'lucide-react';
import { useBillingStore } from '@/store/billingStore';
import PricingSection from './PricingSection';

export default function UpgradeModal() {
  const isOpen = useBillingStore((s) => s.isUpgradeModalOpen);
  const isRazorpayOpen = useBillingStore((s) => s.isRazorpayCheckoutOpen);
  const canCheckout = useBillingStore((s) => s.billingMode.canCheckout);
  const billingMode = useBillingStore((s) => s.billingMode);
  const targetPlan = useBillingStore((s) => s.upgradeModalPlan);
  const targetDuration = useBillingStore((s) => s.upgradeModalDuration);
  const closeUpgradeModal = useBillingStore((s) => s.closeUpgradeModal);
  const userEntitlement = useBillingStore((s) => s.userEntitlement);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRazorpayOpen) closeUpgradeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isRazorpayOpen, closeUpgradeModal]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[10075] bg-transparent flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label="Upgrade GrindBoard Pass"
      onClick={() => {
        if (!isRazorpayOpen) closeUpgradeModal();
      }}
    >
      <div
        data-overlay-interactive="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[92dvh] flex flex-col rounded-3xl bg-slate-950 border border-slate-800 ring-1 ring-white/10 overflow-hidden text-white"
      >
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-slate-800/80 bg-slate-900/60 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center text-sky-400 shrink-0">
              <Crown className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-white truncate flex items-center gap-2">
                <span>GrindBoard Prepaid Passes</span>
                {canCheckout && billingMode.isSandbox && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/35 text-amber-300 text-[10px] font-bold uppercase tracking-wider shrink-0">
                    Test Mode · Sandbox
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                One-Time Prepaid Pass · No Auto-Renewal · Current:{' '}
                <strong className="uppercase text-sky-400">{userEntitlement.effectivePlan}</strong>
                {userEntitlement.isLifetime
                  ? ' · Lifetime'
                  : userEntitlement.planExpiresAt
                    ? ` · Expires ${new Date(userEntitlement.planExpiresAt).toLocaleDateString()}`
                    : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeUpgradeModal}
            aria-label="Close upgrade modal"
            className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 sm:p-6">
          <PricingSection initialPlan={targetPlan} initialDuration={targetDuration} compact />
        </div>
      </div>
    </div>,
    document.body,
  );
}
