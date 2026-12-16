import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from 'next';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const config: NextConfig = {
  transpilePackages: ['@kasuwa/ui', '@kasuwa/shared'],
  reactStrictMode: true,
  poweredByHeader: false,
  // The dev badge sits over bottom-right buttons and blocks automated clicks; E2E runs turn it off.
  ...(process.env.E2E ? { devIndicators: false as const } : {}),
  experimental: { optimizePackageImports: ['lucide-react', '@kasuwa/ui'] },
  async rewrites() {
    const api = process.env.API_URL ?? 'http://localhost:4100';
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
};

export default withNextIntl(config);
