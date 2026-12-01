'use client';

import { HTMLAttributes, forwardRef } from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'secondary' | 'destructive' | 'outline' | 'news2-red' | 'news2-yellow' | 'news2-green' | 'news2-blue';
}

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, variant = 'default', ...props }, ref) => {
    const variants = {
      default: 'bg-deep-teal text-white',
      secondary: 'bg-slate-700 text-white',
      destructive: 'bg-news2-red/20 text-news2-red border border-news2-red/30',
      outline: 'border-2 border-slate-500 text-slate-300',
      'news2-blue': 'bg-blue-600/20 text-blue-600 border border-blue-600/30',
      'news2-red': 'bg-news2-red/20 text-news2-red border border-news2-red/30',
      'news2-yellow': 'bg-news2-yellow/20 text-news2-yellow border border-news2-yellow/30',
      'news2-green': 'bg-news2-green/20 text-news2-green border border-news2-green/30',
    };

    return (
      <span
        ref={ref}
        className={cn(
          'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold transition-colors',
          variants[variant],
          className
        )}
        {...props}
      />
    );
  }
);

Badge.displayName = 'Badge';