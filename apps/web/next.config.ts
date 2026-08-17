import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Workspace packages ship TS source with no build step of their own, so
  // Next has to transpile them itself rather than expecting compiled JS.
  transpilePackages: ["@nahj/core"],
};

export default nextConfig;
