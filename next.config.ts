import type { NextConfig } from "next";

// Only the Docker build sets this. A local `npm run build` and `npm start` stay as they were.
const standalone = process.env.GOODTUBE_STANDALONE === "1";

const config: NextConfig = {
  serverExternalPackages: ["node:sqlite"],
  ...(standalone && {
    output: "standalone",
    // The app does not use next/image. Leaving sharp (native code) out keeps the output portable,
    // so an arm64 machine can assemble an amd64 image without emulation.
    images: { unoptimized: true },
    // The "**" key also matches Next's own server trace, which is what pulls sharp in.
    outputFileTracingExcludes: { "**": ["node_modules/sharp/**/*", "node_modules/@img/**/*"] },
  }),
};

export default config;
