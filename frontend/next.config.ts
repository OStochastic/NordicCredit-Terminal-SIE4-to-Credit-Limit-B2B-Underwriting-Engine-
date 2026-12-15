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

    // Only proxy /api to local FastAPI during local development.
    // In production (e.g. Vercel), frontend API calls go directly to relative /api.
    if (process.env.NODE_ENV === "development") {
      return [
        {
          source: "/api/:path*",
          destination: "http://localhost:8000/api/:path*",
        },
      ];
    }

    return [];
  },
};

export default nextConfig;
