import { wayfinderSecurityHeaders } from "@wayfinder/branding/security-headers";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@wayfinder/auth-ui", "@wayfinder/branding", "@wayfinder/supabase"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: wayfinderSecurityHeaders(),
      },
    ];
  },
};

export default nextConfig;
