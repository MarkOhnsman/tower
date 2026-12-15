import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  // Bootstrap 5.3's Sass uses @import and older functions that current Sass warns about on every
  // build. Hide warnings from dependencies and these deprecations so real warnings stay visible.
  sassOptions: {
    quietDeps: true,
    silenceDeprecations: ["import", "global-builtin", "color-functions", "if-function"],
  },
};

export default nextConfig;
