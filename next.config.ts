import { createRequire } from "node:module";
import { resolve } from "node:path";
import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants.js";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "pdf-parse",
    "@napi-rs/canvas",
    "@opentelemetry/auto-instrumentations-node",
    "@opentelemetry/sdk-node",
    "@xenova/transformers",
    "onnxruntime-node",
  ],
};

export default withSentryConfig(async (phase: string) => {
  if (phase !== PHASE_PRODUCTION_BUILD) return nextConfig;

  // Next's route trace cannot follow the worker launched by the bundled handler.
  const loadModule = createRequire(resolve("next.config.ts"));
  const { nodeFileTrace }: {
    nodeFileTrace(entries: string[]): Promise<{ fileList: Set<string> }>;
  } = loadModule("next/dist/compiled/@vercel/nft");
  const { fileList } = await nodeFileTrace(["lib/reranker/inference-worker.mjs"]);
  return {
    ...nextConfig,
    outputFileTracingIncludes: {
      "/api/recruiter/candidates": Array.from(fileList, file => `./${file}`),
    },
  };
}, {
  // For all available options, see:
  // https://www.npmjs.com/package/@sentry/webpack-plugin#options

  org: "production-gr",

  project: "getfinaloffer",

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Uncomment to route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  // This can increase your server load as well as your hosting bill.
  // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
  // side errors will fail.
  // tunnelRoute: "/monitoring",

  webpack: {
    // Enables automatic instrumentation of Vercel Cron Monitors. (Does not yet work with App Router route handlers.)
    // See the following for more information:
    // https://docs.sentry.io/product/crons/
    // https://vercel.com/docs/cron-jobs
    automaticVercelMonitors: true,

    // Tree-shaking options for reducing bundle size
    treeshake: {
      // Automatically tree-shake Sentry logger statements to reduce bundle size
      removeDebugLogging: true,
    },
  },
});
