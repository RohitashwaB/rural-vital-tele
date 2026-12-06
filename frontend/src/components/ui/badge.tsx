'use client';

import type { HTMLAttributes} from 'react';
import { forwardRef } from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'success' | 'warning' | 'error' | 'primary' | 'outline' | 'numeric' | 'news2-red' | 'news2-yellow' | 'news2-green' | 'news2-blue';
}

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, variant = 'default', ...props }, ref) => {
    const variants = {
      default: 'bg-primary-container text-on-primary-container border border-primary rounded-full',
      success: 'bg-success-container text-on-success-container border border-primary rounded-full',
      warning: 'bg-warning-container text-on-warning-container border border-warning-accent rounded-full',
      error: 'bg-danger text-on-danger rounded-full',
      primary: 'bg-primary-container text-on-primary-container border border-primary rounded-full',
      outline: 'bg-transparent text-on-surface border border-outline rounded-full',
      numeric: 'bg-danger text-on-danger rounded-full min-w-6 h-6 px-gutter-sm inline-flex items-center justify-center',
      'news2-red': 'bg-news2-red text-on-news2-red rounded-full',
      'news2-yellow': 'bg-news2-yellow text-on-news2-yellow rounded-full',
      'news2-green': 'bg-news2-green text-on-news2-green rounded-full',
      'news2-blue': 'bg-news2-blue text-on-news2-blue rounded-full',
    };

    return (
      <span
        ref={ref}
        className={cn(
          'inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs font-label text-label-md transition-colors',
          variants[variant],
          className
        )}
        {...props}
      />
    );
  }
);

Badge.displayName = 'Badge';