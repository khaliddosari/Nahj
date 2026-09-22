import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Workspace packages ship TS source with no build step of their own, so
  // Next has to transpile them itself rather than expecting compiled JS.
  transpilePackages: ["@nahj/core", "@nahj/db"],

  // Those packages are ESM and import each other with explicit .js specifiers,
  // which is what Node requires and what tsc emits. Nothing writes those .js
  // files, so the bundler has to be told that a .js specifier means the .ts
  // beside it. Without this the build fails on `./client.js` from @nahj/db.
  webpack(config) {
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
  turbopack: {
    resolveExtensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".json"],
  },
};

export default nextConfig;
