'use client';

import { useEffect } from 'react';

async function warmOfflineRoutes() {
  if (typeof window === 'undefined' || !navigator.onLine) return;
  try {
    const routes = ['/dashboard', '/', '/manifest.webmanifest?v=2'];
    await Promise.allSettled(
      routes.map((route) => fetch(route, { credentials: 'include' }))
    );
  } catch {
    /* ignore background warm errors */
  }
}

export default function PwaRegister() {
  useEffect(() => {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      if (process.env.NODE_ENV === 'development') {
        navigator.serviceWorker.getRegistrations().then(function(registrations) {
          for (const registration of registrations) {
            registration.unregister();
            console.log('Stale PWA Service Worker unregistered in dev mode');
          }
        });
      } else {
        navigator.serviceWorker
          .register('/sw.js', { scope: '/', updateViaCache: 'none' })
          .then(async (registration) => {
            console.log('PWA Service Worker registered with scope:', registration.scope);
            await navigator.serviceWorker.ready;
            // Warm HTML shells through active SW so refreshing /dashboard or / offline never hits ERR_INTERNET_DISCONNECTED
            if (navigator.serviceWorker.controller) {
              void warmOfflineRoutes();
            } else {
              navigator.serviceWorker.addEventListener(
                'controllerchange',
                () => {
                  void warmOfflineRoutes();
                },
                { once: true }
              );
            }
          })
          .catch((error) => {
            console.error('PWA Service Worker registration failed:', error);
          });
      }
    }
  }, []);

  return null;
}
