'use client';

import { cn } from '@/lib/utils';

interface UserAvatarProps {
  name: string;
  role: 'ADMIN' | 'DOCTOR';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function UserAvatar({ name, role, size = 'md', className }: UserAvatarProps) {
  const sizes = {
    sm: 'h-6 w-6 text-xs',
    md: 'h-8 w-8 text-sm',
    lg: 'h-12 w-12 text-base',
  };

  const roleColors = {
    ADMIN: 'bg-purple-600',
    DOCTOR: 'bg-blue-600',
  };

  const initials = name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  return (
    <div
      className={cn(
        'rounded-full flex items-center justify-center font-semibold text-white',
        sizes[size],
        roleColors[role],
        className
      )}
      aria-label={`${name} (${role})`}
    >
      {initials}
    </div>
  );
}