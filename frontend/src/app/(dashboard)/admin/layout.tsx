'use client';

import { RoleGuard } from '@/components/common/RoleGuard';
import { usePathname, useRouter } from 'next/navigation';
import { useLogout } from '@/hooks/auth.hooks';
import { useCurrentUser } from '@/hooks/auth.hooks';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useEffect } from 'react';

const navItems = [
  { href: '/admin', label: 'Overview', icon: 'admin_panel_settings' },
  { href: '/admin/users', label: 'Users', icon: 'people' },
  { href: '/admin/patients', label: 'Patients', icon: 'assignment_ind' },
  { href: '/admin/devices', label: 'Devices', icon: 'memory' },
  { href: '/admin/rulesets', label: 'Rulesets', icon: 'rule' },
  { href: '/admin/sms-governance', label: 'SMS', icon: 'sms' },
  { href: '/admin/audit', label: 'Audit', icon: 'history' },
] as const;

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isLoading } = useCurrentUser();
  const logoutMutation = useLogout();

  const handleLogout = () => {
    logoutMutation.mutate();
  };

  // No authenticated session → send to login (not /unauthorized).
  useEffect(() => {
    if (!isLoading && !user) {
      router.push('/login');
    }
  }, [isLoading, user, router]);



  return (
    <RoleGuard allowedRoles={['ADMIN']}>
      <div className="min-h-[1024px] flex flex-col">
        <header className="bg-surface-lowest border-b border-outline sticky top-0 z-30">
          <div className="max-w-7xl mx-auto px-page-margin py-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
            <div className="flex items-center gap-gutter-md">
              <div className="w-11 h-11 rounded bg-primary text-on-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">admin_panel_settings</span>
              </div>
              <div className="flex flex-col">
                <h1 className="font-title text-title-lg text-on-surface">Rural Vitals — Admin Governance</h1>
                <div className="flex items-center gap-gutter-sm">
                  <Badge variant="success" className="inline-flex items-center gap-gutter-xs">
                    <span className="material-symbols-outlined text-label-md" aria-hidden="true">check_circle</span>
                    <span className="font-label text-label-md">Healthy</span>
                  </Badge>
                  <span className="font-mono text-mono-sm text-on-surface-variant">ROLE: ADMIN</span>
                </div>
              </div>
            </div>

            <nav aria-label="Admin Navigation" className="flex flex-wrap items-center gap-gutter-sm">
              {navItems.map((item) => {
                const isActive = item.href === pathname;
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    className={cn(
                      'inline-flex items-center justify-center min-h-12 px-gutter-md font-label text-label-lg rounded transition-colors duration-state-change ease-state-change',
                      isActive
                        ? 'bg-primary text-on-primary'
                        : 'bg-surface-lowest text-on-surface border border-outline hover:bg-primary-container'
                    )}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    <span className="material-symbols-outlined text-label-lg mr-2" aria-hidden="true">{item.icon}</span>
                    {item.label}
                  </a>
                );
              })}
              <Button variant="danger" onClick={handleLogout}>
                <span className="material-symbols-outlined text-label-lg mr-2" aria-hidden="true">logout</span>
                Logout
              </Button>
            </nav>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-page-margin py-gutter-xl">
          {children}
        </main>
      </div>
    </RoleGuard>
  );
}