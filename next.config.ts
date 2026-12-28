import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  serverExternalPackages: [
    '@google/genai',
    'docx',
    'sharp',
    '@supabase/supabase-js',
    '@supabase/server',
  ],
  experimental: {
    serverActions: {
      bodySizeLimit: '150mb',
    },
  },
  allowedDevOrigins: [
    'sb-7hjcilt1u0r0.vercel.run',
    'ais-dev-a4ru4lcomylaxnxhfk5xmo-491619220893.europe-west2.run.app',
    'ais-pre-a4ru4lcomylaxnxhfk5xmo-491619220893.europe-west2.run.app',
  ],
};

export default nextConfig;
