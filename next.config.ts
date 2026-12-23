import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  allowedDevOrigins: ['sb-7hjcilt1u0r0.vercel.run'],
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ['docx', '@google/genai'],
};

export default nextConfig;
