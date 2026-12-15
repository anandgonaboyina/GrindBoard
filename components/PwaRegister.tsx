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

            // Periodically check for Next.js SW/media updates so long-running desktop wallpaper sessions
            // pull new releases automatically without reinstalling or recompiling the desktop shell.
            let lastUpdateCheck = Date.now();
            const checkForSwUpdate = () => {
              if (!navigator.onLine) return;
              const now = Date.now();
              if (now - lastUpdateCheck < 5 * 60 * 1000) return;
              lastUpdateCheck = now;
              registration.update().catch(() => {});
            };

            const updateInterval = window.setInterval(checkForSwUpdate, 30 * 60 * 1000);
            window.addEventListener('online', checkForSwUpdate);
            window.addEventListener('focus', checkForSwUpdate);

            // Cleanup listeners if component ever unmounts
            void updateInterval;
          })
          .catch((error) => {
            console.error('PWA Service Worker registration failed:', error);
          });
      }
    }
  }, []);

  return null;
}
