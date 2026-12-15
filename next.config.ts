import type { NextConfig } from "next";
import withPWAInit, { runtimeCaching as defaultRuntimeCaching } from "@ducanh2912/next-pwa";

const withPWA = withPWAInit({
  dest: "public",
  disable: process.env.NODE_ENV === 'development', // Disable in dev to prevent infinite compile loops
  cacheStartUrl: true,
  dynamicStartUrl: false,
  cacheOnFrontEndNav: true,
  aggressiveFrontEndNavCaching: true,
  reloadOnOnline: false,
  customWorkerSrc: "worker",
  // Precache default wallpapers, ringtones, and companions so offline playback and automatic
  // background updates work via Next.js deploys without recompiling the desktop shell.
  publicExcludes: [
    '!noprecache/**/*',
    '!branding/*.mp4',
    '!wallpaper-tutorial/**/*',
    '!latex-worker/**/*',
  ],
  // Disabling automatic register so our custom client component handles it
  register: false,
  extendDefaultRuntimeCaching: true,
  workboxOptions: {
    skipWaiting: true,
    clientsClaim: true,
    maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
    exclude: [
      /\/_next\/static\/.*(?<!\.p)\.woff2/,
      /\.map$/,
      /^manifest.*\.js$/,
      /\/_next\/static\/chunks\/app\/api\//,
    ],
    runtimeCaching: [
      ...defaultRuntimeCaching.map((entry) => {
        if (entry?.options?.cacheName === 'pages' || entry?.options?.cacheName === 'start-url') {
          return {
            ...entry,
            options: {
              ...entry.options,
              networkTimeoutSeconds: 3,
            },
          };
        }
        return entry;
      }),
    ],
  },
});

const nextConfig: NextConfig = {
  // @ts-ignore - Some custom or newer Next.js versions use this for host check bypassing
  allowedDevOrigins: ['172.21.114.230', '192.168.1.5', '10.197.163.230'],
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          { key: "Access-Control-Allow-Credentials", value: "true" },
          { key: "Access-Control-Allow-Origin", value: "*" }, // replace this your actual origin
          { key: "Access-Control-Allow-Methods", value: "GET,DELETE,PATCH,POST,PUT" },
          { key: "Access-Control-Allow-Headers", value: "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization" },
        ]
      }
    ]
  }
};

export default withPWA(nextConfig);
