'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface AuthLayoutProps {
  children: ReactNode;
  className?: string;
}

export function AuthLayout({ children, className }: AuthLayoutProps) {
  return (
    <div className={cn('min-h-screen bg-clinical-slate flex items-center justify-center p-4', className)}>
      {children}
    </div>
  );
}