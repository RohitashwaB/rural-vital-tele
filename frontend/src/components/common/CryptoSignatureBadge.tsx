'use client';

import React from 'react';
import { Shield, ShieldCheck, ShieldAlert, Clock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface CryptoSignatureBadgeProps {
  status: 'verified' | 'failed' | 'pending' | 'revoked';
  keyId?: string;
  timestamp?: number;
  className?: string;
}

type Config = {
  icon: React.ComponentType<{ className?: string; ariaHidden?: boolean }>;
  label: string;
  variant: 'news2-green' | 'news2-red' | 'news2-yellow';
  iconColor: string;
};

export function CryptoSignatureBadge({ status, keyId, timestamp, className }: CryptoSignatureBadgeProps) {
  const configs: Record<CryptoSignatureBadgeProps['status'], Config> = {
    verified: {
      icon: ShieldCheck as React.ComponentType<{ className?: string; ariaHidden?: boolean }>,
      label: 'Verified',
      variant: 'news2-green' as const,
      iconColor: 'text-news2-green',
    },
    failed: {
      icon: ShieldAlert as React.ComponentType<{ className?: string; ariaHidden?: boolean }>,
      label: 'Failed',
      variant: 'news2-red' as const,
      iconColor: 'text-news2-red',
    },
    pending: {
      icon: Shield as React.ComponentType<{ className?: string; ariaHidden?: boolean }>,
      label: 'Verifying...',
      variant: 'news2-yellow' as const,
      iconColor: 'text-news2-yellow',
    },
    revoked: {
      icon: ShieldAlert as React.ComponentType<{ className?: string; ariaHidden?: boolean }>,
      label: 'Key Revoked',
      variant: 'news2-red' as const,
      iconColor: 'text-news2-red',
    },
  };

  const config = configs[status];
  const Icon = config.icon;

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <Badge variant={config.variant} className="gap-1.5">
        <Icon className={cn('h-3 w-3', config.iconColor)} aria-hidden="true" />
        {config.label}
      </Badge>

      {keyId && (
        <span className="text-xs font-mono text-slate-400 px-2 py-0.5 bg-slate-800 rounded">
          {keyId}
        </span>
      )}

      {timestamp && (
        <span className="flex items-center gap-1 text-xs text-slate-500">
          <Clock className="h-3 w-3" aria-hidden="true" />
          {new Date(timestamp).toLocaleTimeString()}
        </span>
      )}
    </div>
  );
}