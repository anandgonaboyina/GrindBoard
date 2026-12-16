'use client';

import { useEffect } from 'react';
import { X, Sparkles } from 'lucide-react';
import AuthForm from './AuthForm';

interface AuthModalProps {
  isOpen: boolean;
  initialMode: 'login' | 'register';
  onClose: () => void;
  onTryDemo?: () => void;
  demoLoading?: boolean;
}

export default function AuthModal({
  isOpen,
  initialMode,
  onClose,
  onTryDemo,
  demoLoading = false,
}: AuthModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-md animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[440px] max-h-[92dvh] overflow-y-auto custom-scrollbar rounded-3xl bg-slate-900/95 border border-slate-800 shadow-[0_30px_90px_rgba(0,0,0,0.85)] p-5 sm:p-7 text-slate-100 animate-in zoom-in-95 duration-150"
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-400/60 to-transparent" />

        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <img
              src="/icon.png"
              alt="GrindBoard"
              className="w-6 h-6 rounded-lg border border-slate-700 object-cover"
            />
            <span className="text-xs font-semibold tracking-wide text-slate-400">
              GrindBoard Account
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="p-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-700/80 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <AuthForm initialMode={initialMode} variant="modal" />

        {onTryDemo && (
          <div className="mt-4 pt-4 border-t border-slate-800 flex items-center justify-between gap-3 text-xs">
            <span className="text-slate-400">Just testing the workspace?</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onTryDemo();
              }}
              disabled={demoLoading}
              className="inline-flex items-center gap-1.5 font-semibold text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Launch 25m Demo</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
