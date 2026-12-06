'use client';

import type { ReactNode } from 'react';
import { Fragment } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  title?: string;
  description?: string;
}

export function Dialog({ open, onOpenChange, children, title, description }: DialogProps) {
  if (!open) return null;

  return (
    <Fragment>
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 animate-fade-in"
        onClick={() => onOpenChange(false)}
        aria-hidden="true"
      />
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={cn('w-full max-w-lg bg-slate-800 border border-slate-700 rounded-xl shadow-xl animate-slide-up')}>
          {(title || description) && (
            <div className="flex items-start justify-between p-6 border-b border-slate-700">
              <div>
                {title && <h2 className="text-lg font-semibold text-white">{title}</h2>}
                {description && <p className="text-sm text-slate-400 mt-1">{description}</p>}
              </div>
              <button
                onClick={() => onOpenChange(false)}
                className="p-1 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors"
                aria-label="Close dialog"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          )}
          <div className="p-6">{children}</div>
        </div>
      </div>
    </Fragment>
  );
}

export interface DialogContentProps {
  children: ReactNode;
  className?: string;
}

export function DialogContent({ children, className }: DialogContentProps) {
  return <div className={cn('p-6', className)}>{children}</div>;
}

export function DialogHeader({ children, className }: DialogContentProps) {
  return <div className={cn('flex flex-col space-y-1.5', className)}>{children}</div>;
}

export function DialogTitle({ children, className }: DialogContentProps) {
  return <h2 className={cn('text-lg font-semibold text-white', className)}>{children}</h2>;
}

export function DialogDescription({ children, className }: DialogContentProps) {
  return <p className={cn('text-sm text-slate-400', className)}>{children}</p>;
}

export function DialogFooter({ children, className }: DialogContentProps) {
  return <div className={cn('flex items-center justify-end space-x-3', className)}>{children}</div>;
}