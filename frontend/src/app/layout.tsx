import type { Metadata, Viewport } from 'next';
import { Providers } from '@/providers';
import { GoeyToaster } from '@/components/ui/goey-toaster';
import { OfflineStatusBanner } from '@/components/common/OfflineStatusBanner';
import './globals.css';

export const metadata: Metadata = {
  title: 'Rural Vitals Triage System',
  description: 'Offline-capable NEWS2 triage & cryptographic referral system for rural clinics',
  keywords: ['NEWS2', 'triage', 'rural health', 'telemedicine', 'clinical decision support'],
  authors: [{ name: 'Rural Vitals Team' }],
  creator: 'Rural Vitals',
  publisher: 'Rural Vitals',
  robots: 'noindex, nofollow',
  openGraph: {
    title: 'Rural Vitals Triage System',
    description: 'Offline-capable NEWS2 triage & cryptographic referral system for rural clinics',
    type: 'website',
    locale: 'en_GB',
    siteName: 'Rural Vitals',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Rural Vitals Triage System',
    description: 'Offline-capable NEWS2 triage & cryptographic referral system for rural clinics',
  },
  icons: {
    icon: '/icons/logo.svg',
    shortcut: '/icons/logo.svg',
    apple: '/icons/logo.svg',
  },
  manifest: '/manifest.json',
};

export const viewport: Viewport = {
  themeColor: '#15803D',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en-GB" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Archivo:wght@600;700&family=Commissioner:wght@400;600;700&family=Spline+Sans+Mono:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=block"
          rel="stylesheet"
        />
        <style>{`
          .material-symbols-outlined {
            display: inline-block;
            width: 1em;
            height: 1em;
            line-height: 1 !important;
            box-sizing: content-box;
            overflow: hidden;
            white-space: nowrap;
            direction: ltr;
            vertical-align: middle;
          }
        `}</style>
      </head>
      <body className="font-body bg-surface text-on-surface antialiased min-h-[1024px]">
        <Providers>
          {children}
          <GoeyToaster />
          <OfflineStatusBanner />
        </Providers>
      </body>
    </html>
  );
}