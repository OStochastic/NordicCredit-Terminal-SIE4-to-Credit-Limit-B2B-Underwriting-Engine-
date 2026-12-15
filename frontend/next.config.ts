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

    // Only proxy /api to local FastAPI during standalone local development (`npm run dev`).
    // Under Vercel (`vercel dev`, preview, or production), top-level vercel.json rewrites route /api/(.*) to backend.
    if (process.env.NODE_ENV === "development" && !process.env.VERCEL) {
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
