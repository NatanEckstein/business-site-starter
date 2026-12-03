import { allowedImageHosts } from './config/image-hosts.mjs';

/**
 * Next configuration.
 *
 * Security headers and the Content-Security-Policy are not here: they need a
 * per-request nonce, so they are built in `src/core/security/csp.ts` and applied
 * by `src/proxy.ts`.
 */

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Ownership verifiers must find metadata in the initial HTML <head>,
  // regardless of their User-Agent. Wait for metadata before streaming.
  htmlLimitedBots: /.*/,
  images: {
    // See config/image-hosts.mjs — never widen this to a wildcard.
    remotePatterns: allowedImageHosts(process.env.S3_PUBLIC_BASE_URL),
    formats: ['image/avif', 'image/webp'],
  },
  experimental: {
    // Keep server-only packages out of any client graph.
    serverActions: { bodySizeLimit: '8mb' },
  },
  typescript: { ignoreBuildErrors: false },
  // The admin's "prepare the databases" button loads the starter content,
  // which may name files in src/site/content/media (mediaFile): a deployed
  // function has only the files traced into it, so these travel with it.
  outputFileTracingIncludes: {
    '/api/admin/v1/system/databases': ['./src/site/content/media/**/*'],
  },
  // `next dev` would otherwise add its own block to AGENTS.md on every run.
  // AGENTS.md is this repository's agent guide, written by hand, and already
  // carries the same pointer to Next's bundled docs.
  agentRules: false,
};

export default nextConfig;
