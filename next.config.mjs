/** @type {import('next').NextConfig} */
// App/agent only: no landing page and no hosting-provider config in this repo.
// Marketing routes live on the landing site; old links redirect there.
const LANDING = "https://www.agenticvnus.xyz";
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [
      // the free trial was removed: old links go to the plan chooser
      { source: "/start-trial", destination: "/choose-plan", permanent: true },
      ...["/pricing", "/docs", "/venus-dive", "/terms", "/privacy", "/free"].map(
        (source) => ({ source, destination: `${LANDING}${source}`, permanent: false }),
      ),
    ];
  },
  experimental: {
    serverComponentsExternalPackages: ["@sparticuz/chromium", "playwright-core", "nodemailer"],
    outputFileTracingIncludes: {
      "/api/browser": ["./node_modules/@sparticuz/chromium/**/*"],
    },
  },
};

export default nextConfig;
