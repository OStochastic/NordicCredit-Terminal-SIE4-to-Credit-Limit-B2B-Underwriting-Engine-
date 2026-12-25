import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    const explicitBackend = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "");
    if (explicitBackend) {
      return [
        {
          source: "/api/:path*",
          destination: `${explicitBackend}/api/:path*`,
        },
      ];
    }

    // Proxy /api to local FastAPI (explicit IPv4 127.0.0.1 to avoid IPv6 ::1 resolution issues)
    // during standalone local development (`npm run dev`).
    // Under Vercel Multi-Services (`vercel dev`, preview, or production), top-level vercel.json rewrites handle /api/(.*).
    if (process.env.NODE_ENV === "development" && !process.env.VERCEL) {
      return [
        {
          source: "/api/:path*",
          destination: "http://127.0.0.1:8000/api/:path*",
        },
      ];
    }

    return [];
  },
};

export default nextConfig;
