import type { Metadata } from 'next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import './globals.css';

export const metadata: Metadata = {
  title: 'VoiceCraft — Professional Voice & Audio Processing Studio',
  description:
    'Professional voice generation, transcription, multi-speaker detection, voice separation, and audio transformation studio.',
  openGraph: {
    title: 'VoiceCraft — Professional Voice & Audio Processing Studio',
    description:
      'Professional voice generation, transcription, multi-speaker detection, voice separation, and audio transformation studio.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="bg-[#060911] text-slate-100 antialiased selection:bg-violet-500/30 selection:text-white">
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
