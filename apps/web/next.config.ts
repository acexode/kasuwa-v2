import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from 'next';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const dev = process.env.NODE_ENV !== 'production';
// Next injects inline bootstrap scripts, so script-src needs 'unsafe-inline' until nonces are wired in.
const cspFor = (embeddable: boolean) => [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? ' ws:' : ''}`,
  "frame-src 'self' blob: data: https://www.youtube-nocookie.com https://player.vimeo.com https://www.loom.com",
  "worker-src 'self' blob:",
  // Embeddable pages get frame-ancestors from middleware.ts (per-workspace allowlist); a second value here would override it.
  ...(embeddable ? [] : ["frame-ancestors 'none'"]),
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const baseHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), payment=()' },
  ...(dev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=15552000; includeSubDomains' }]),
];
const securityHeaders = [{ key: 'Content-Security-Policy', value: cspFor(false) }, { key: 'X-Frame-Options', value: 'DENY' }, ...baseHeaders];
const embeddableHeaders = [{ key: 'Content-Security-Policy', value: cspFor(true) }, ...baseHeaders];

const config: NextConfig = {
  transpilePackages: ['@kasuwa/ui', '@kasuwa/shared'],
  // Lets a verification build run beside a live dev server without overwriting its .next folder.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  // The dev badge sits over bottom-right buttons and blocks automated clicks; E2E runs turn it off.
  ...(process.env.E2E ? { devIndicators: false as const } : {}),
  experimental: { optimizePackageImports: ['lucide-react', '@kasuwa/ui'] },
  async headers() {
    // /api responses come from the API, which sets its own headers and serves embeddable public pages.
    return [
      { source: '/((?!api/|book/|portal/|survey/).*)', headers: securityHeaders },
      { source: '/:section(book|portal|survey)/:path*', headers: embeddableHeaders },
    ];
  },
  async rewrites() {
    const api = process.env.API_URL ?? 'http://localhost:4100';
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
};

export default withNextIntl(config);
