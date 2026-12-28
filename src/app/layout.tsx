import type { Metadata } from 'next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Social Screenshot Generator — Automated Mockup Studio',
  description:
    'Automatically detect social media platforms from URLs, extract usernames, match uploaded screenshot templates, and export high-quality customized mockups.',
  openGraph: {
    title: 'Social Screenshot Generator — Automated Mockup Studio',
    description:
      'Automatically detect social media platforms from URLs, extract usernames, match uploaded screenshot templates, and export high-quality customized mockups.',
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
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#F6F7F9] text-slate-900 antialiased selection:bg-blue-100 selection:text-slate-900">
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
