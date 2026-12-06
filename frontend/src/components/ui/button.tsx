'use client';

import type { ButtonHTMLAttributes } from 'react';
import { forwardRef } from 'react';
import { cn } from '@/lib/utils';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'with-icon' | 'icon' | 'danger' | 'ghost' | 'outline' | 'destructive';
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'icon';
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading, disabled, children, ...props }, ref) => {
    const baseStyles = 'inline-flex items-center justify-center gap-gutter-sm font-label transition-colors duration-state-change ease-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:pointer-events-none';

    const variants = {
      primary: 'bg-primary text-on-primary rounded min-h-12 px-gutter-lg py-gutter-sm hover:bg-secondary',
      secondary: 'bg-surface-lowest text-primary border border-primary rounded min-h-12 px-gutter-lg py-gutter-sm hover:bg-primary-container',
      'with-icon': 'bg-primary-container text-on-primary-container border border-primary rounded min-h-12 px-gutter-lg py-gutter-sm hover:bg-secondary-container',
      icon: 'bg-surface-lowest text-on-surface border border-outline rounded min-h-10 min-w-10 px-gutter-md',
      danger: 'bg-danger-container text-on-danger-container border border-danger rounded min-h-12 px-gutter-md hover:bg-danger hover:text-on-danger',
      ghost: 'bg-transparent text-on-surface hover:bg-surface-container rounded min-h-12 px-gutter-md',
      outline: 'bg-transparent text-primary border border-primary rounded min-h-12 px-gutter-lg py-gutter-sm hover:bg-primary-container',
      destructive: 'bg-danger text-on-danger rounded min-h-12 px-gutter-lg py-gutter-sm hover:bg-red-700',
    };

    const sizes = {
      sm: 'min-h-10 px-gutter-md text-label-md',
      md: 'min-h-12 px-gutter-lg text-label-lg',
      lg: 'min-h-14 px-gutter-xl text-label-lg',
      xl: 'min-h-14 px-gutter-xl text-label-lg w-full',
      icon: 'min-h-10 min-w-10 p-0',
    };

    return (
      <button
        ref={ref}
        className={cn(baseStyles, variants[variant], sizes[size], className)}
        disabled={disabled || loading}
        {...props}
      >
        {loading && (
          <svg className="animate-spin" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';