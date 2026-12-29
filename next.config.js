const createNextIntlPlugin = require('next-intl/plugin')

// Locale comes from the clinic record, not the URL, so there is no routing
// config here — just the pointer to the request config. See docs/LOCALIZATION.md.
const withNextIntl = createNextIntlPlugin('./lib/i18n/request.ts')
const { buildContentSecurityPolicy } = require('./lib/content-security-policy')

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // pino does dynamic requires (transports); keep it a native server dependency
  // rather than bundling it into route handlers.
  serverExternalPackages: ['pino'],
  images: {
    unoptimized: true,
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
  // Production optimizations
  poweredByHeader: false,
  compress: true,
  reactStrictMode: true,
  // Ignore TypeScript errors in test files during build
  typescript: {
    ignoreBuildErrors: false,
  },
  // Logging
  logging: {
    fetches: {
      fullUrl: false,
    },
  },
  // CORS for mobile app (Bearer tokens; no cross-origin cookies) + security headers
  async headers() {
    return [
      {
        // CORS headers for API routes (mobile app access). Keep this
        // non-credentialed: `*` must never be combined with
        // Access-Control-Allow-Credentials, and cookies are not allowed.
        source: '/api/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Access-Control-Allow-Methods', value: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' },
          {
            key: 'Access-Control-Allow-Headers',
            value: 'Content-Type, Authorization, X-CSRF-Token',
          },
          { key: 'Access-Control-Max-Age', value: '600' },
        ],
      },
      {
        // Security headers for all routes. The CSP here is the baseline for
        // every response; page responses additionally get a per-request
        // nonce-based CSP from proxy.ts, which browsers intersect with this one.
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: buildContentSecurityPolicy() },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' },
        ],
      },
    ]
  },
}

module.exports = withNextIntl(nextConfig)
