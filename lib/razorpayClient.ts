'use client';

const RAZORPAY_SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

export interface RazorpaySuccessPayload {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayFailedPayload {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
  };
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: 'INR' | 'USD';
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
  };
  theme?: {
    color?: string;
  };
  handler: (response: RazorpaySuccessPayload) => void | Promise<void>;
  modal?: {
    ondismiss?: () => void;
  };
}

export interface RazorpayInstance {
  open: () => void;
  on: (event: 'payment.failed', cb: (response: RazorpayFailedPayload) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayInstance;
  }
}

let inFlightScriptLoad: Promise<boolean> | null = null;

export function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (typeof window.Razorpay === 'function') {
    return Promise.resolve(true);
  }
  if (inFlightScriptLoad) {
    return inFlightScriptLoad;
  }

  inFlightScriptLoad = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_SCRIPT_SRC}"]`,
    );
    if (existing) {
      if (typeof window.Razorpay === 'function') {
        inFlightScriptLoad = null;
        resolve(true);
        return;
      }
      existing.addEventListener(
        'load',
        () => {
          inFlightScriptLoad = null;
          resolve(typeof window.Razorpay === 'function');
        },
        { once: true },
      );
      existing.addEventListener(
        'error',
        () => {
          inFlightScriptLoad = null;
          resolve(false);
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = RAZORPAY_SCRIPT_SRC;
    script.async = true;
    script.onload = () => {
      inFlightScriptLoad = null;
      resolve(typeof window.Razorpay === 'function');
    };
    script.onerror = () => {
      inFlightScriptLoad = null;
      script.remove();
      resolve(false);
    };
    document.body.appendChild(script);
  });

  return inFlightScriptLoad;
}
