/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // the free trial was removed: old links go to the plan chooser
  async redirects() {
    return [{ source: "/start-trial", destination: "/choose-plan", permanent: true }];
  },
  experimental: {
    serverComponentsExternalPackages: ["@sparticuz/chromium", "playwright-core", "nodemailer"],
    outputFileTracingIncludes: {
      "/api/browser": ["./node_modules/@sparticuz/chromium/**/*"],
    },
  },
};

export default nextConfig;