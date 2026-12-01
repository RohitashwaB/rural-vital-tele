'use client';

import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Logo } from '@/asset/svg/Logo';

export function Header() {
  return (
    <header className="border-b border-slate-700 bg-slate-900/50 backdrop-blur-sm sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          <Link href="/" className="flex items-center gap-2" aria-label="Rural Vitals Home">
            <Logo className="h-8 w-8" />
            <span className="text-xl font-bold text-white hidden sm:block">Rural Vitals</span>
          </Link>
          <nav className="flex items-center gap-6">
            <Link href="/login" className="text-sm font-medium text-slate-300 hover:text-white transition-colors">
              Sign In
            </Link>
            <Link href="/login" className="bg-deep-teal text-white px-4 py-2 rounded-md text-sm font-medium hover:bg-deep-teal/90 transition-colors">
              Get Started
            </Link>
          </nav>
        </div>
      </div>
    </header>
  );
}