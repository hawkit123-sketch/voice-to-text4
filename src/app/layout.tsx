import type { Metadata } from 'next';
import { DM_Sans, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { SpeedInsights } from '@vercel/speed-insights/next';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-plus-jakarta',
  display: 'swap',
});

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-dm-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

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
    title: 'VoiceCraft — Professional Voice & Audio Processing Studio',
    description:
      'Professional voice generation, transcription, multi-speaker detection, voice separation, and audio transformation studio.',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${plusJakartaSans.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}
    >
      <body className="bg-[#060911] text-slate-100 antialiased selection:bg-violet-500/30 selection:text-white">
        {children}
        <SpeedInsights />
      </body>
    </html>
  );
}
