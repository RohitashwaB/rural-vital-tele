'use client';

import { Button } from '@/components/ui/button';
import { AlertTriangle, Home } from 'lucide-react';

export default function GlobalError({ error: _error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en-GB">
      <head>
        <meta charSet="utf-8" />
        <title>Error - Rural Vitals</title>
      </head>
      <body className="bg-clinical-slate">
        <div className="min-h-screen flex items-center justify-center p-4">
          <div className="text-center max-w-md">
            <AlertTriangle className="h-16 w-16 text-news2-red mx-auto mb-4" />
            <h1 className="text-2xl font-bold text-white mb-2">Application Error</h1>
            <p className="text-slate-400 mb-6">A critical error occurred. Please try refreshing the page.</p>
            <div className="flex gap-3 justify-center">
              <Button variant="primary" onClick={reset}>
                Refresh Page
              </Button>
              <Button variant="outline" onClick={() => window.location.href = '/'}>
                <Home className="h-4 w-4 mr-2" />
                Go Home
              </Button>
            </div>
          </div>
        </div>
      </body>
    </html>
  );
}