'use client';

import type { ReactNode} from 'react';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useRequireAuth } from '@/hooks/auth.hooks';
import { Spinner } from '@/components/ui/spinner';

interface RoleGuardProps {
  children: ReactNode;
  allowedRoles: ('ADMIN' | 'DOCTOR')[];
  fallback?: ReactNode;
}

export function RoleGuard({ children, allowedRoles, fallback }: RoleGuardProps) {
  const { user, isLoading, hasAccess } = useRequireAuth(allowedRoles);
  const router = useRouter();

  useEffect(() => {
    if (!isLoading) {
      if (!user) {
        router.push('/login');
      } else if (!hasAccess) {
        router.push('/unauthorized');
      }
    }
  }, [isLoading, user, hasAccess, router]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-clinical-slate">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!hasAccess) {
    return fallback || null;
  }

  return <>{children}</>;
}