'use client';

import type { ReactNode} from 'react';
import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import type { NavItem } from '@/types';
import { Logo } from '@/asset/svg/Logo';
import { Badge } from '@/components/ui/badge';
import { useRedAlertSocket } from '@/hooks/useRedAlertSocket';

interface DashboardShellProps {
  children: ReactNode;
  navItems: NavItem[];
  userName: string;
  userRole: 'ADMIN' | 'DOCTOR';
  facilityId: string;
  facilityName: string;
  onLogout: () => void;
}

export function DashboardShell({ children, navItems, userName, userRole, facilityId, facilityName, onLogout }: DashboardShellProps) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [wsStatus, setWsStatus] = useState<'connected' | 'reconnecting' | 'offline'>('connected');

  // Get doctor-specific nav items
  const doctorNavItems = navItems.filter((item) => item.roles.includes('DOCTOR'));
  const adminNavItems = navItems.filter((item) => item.roles.includes('ADMIN'));

  // WebSocket connection for RED alerts (optional; falls back to 10s polling on serverless)
  const wsEnabled = Boolean(process.env['NEXT_PUBLIC_WS_URL']);
  useRedAlertSocket({
    facilityId,
    onRedAlert: () => setWsStatus('connected'),
    onQueueUpdate: () => {},
    enabled: wsEnabled,
  });

  return (
    <div className="min-h-screen bg-surface-subtle flex flex-col">
      {/* Top Navigation Header */}
      <header className="bg-surface-lowest border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-page-margin py-gutter-md flex flex-wrap items-center justify-between gap-gutter-lg">
          {/* Facility Identity & Live WS Status */}
          <div className="flex items-center gap-gutter-md">
            <div className="w-11 h-11 rounded bg-primary text-on-primary flex items-center justify-center shrink-0">
              <Logo className="h-6 w-6" />
            </div>
            <div className="flex flex-col">
              <h1 className="font-title text-title-lg text-slate-900">{facilityName}</h1>
              <div className="flex items-center gap-gutter-sm">
                <Badge variant={wsStatus === 'connected' ? 'success' : wsStatus === 'reconnecting' ? 'warning' : 'error'}>
                  {wsStatus === 'connected' && <span className="material-symbols-outlined text-label-md" aria-hidden="true">wifi</span>}
                  {wsStatus === 'reconnecting' && <span className="material-symbols-outlined text-label-md animate-spin" aria-hidden="true">sync</span>}
                  {wsStatus === 'offline' && <span className="material-symbols-outlined text-label-md" aria-hidden="true">wifi_off</span>}
                  <span className="font-label text-label-md">
                    {wsStatus === 'connected' ? 'Online' : wsStatus === 'reconnecting' ? 'Reconnecting' : 'Offline'}
                  </span>
                </Badge>
                <span className="font-mono text-mono-sm text-slate-500 tabular-nums">
                  {wsEnabled ? `WS /ws/alerts/${facilityId.slice(0, 8)}` : 'Live Polling (10s)'}
                </span>
              </div>
            </div>
          </div>

          {/* Primary Navigation Switcher */}
          <nav aria-label={userRole === 'DOCTOR' ? 'Doctor Workstation Navigation' : 'Admin Workstation Navigation'} className="flex flex-wrap items-center gap-gutter-md">
            {userRole === 'DOCTOR' && doctorNavItems.map((item) => {
              const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'inline-flex items-center justify-center min-h-12 px-gutter-lg py-gutter-sm font-label rounded transition-colors duration-state-change ease-state-change',
                    isActive
                      ? 'bg-primary text-on-primary hover:bg-primary-hover'
                      : 'bg-surface-lowest text-primary border border-primary hover:bg-primary-soft'
                  )}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span className="text-label-lg">{item.label}</span>
                  {item.badge && (
                    <Badge variant="numeric" className="ml-gutter-sm">
                      {item.badge}
                    </Badge>
                  )}
                </Link>
              );
            })}
            {userRole === 'ADMIN' && adminNavItems.map((item) => {
              const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'inline-flex items-center justify-center min-h-12 px-gutter-lg py-gutter-sm font-label rounded transition-colors duration-state-change ease-state-change',
                    isActive
                      ? 'bg-primary text-on-primary hover:bg-primary-hover'
                      : 'bg-surface-lowest text-primary border border-primary hover:bg-primary-soft'
                  )}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span className="text-label-lg">{item.label}</span>
                </Link>
              );
            })}

            {/* Scan Walk-In Button for DOCTOR */}
            {userRole === 'DOCTOR' && (
              <button
                id="open-scanner-btn"
                type="button"
                className="inline-flex items-center justify-center gap-gutter-sm min-h-12 px-gutter-lg py-gutter-sm bg-primary-soft text-on-primary-soft border border-primary font-label rounded transition-colors duration-state-change ease-state-change hover:bg-primary-border"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                <span className="text-label-lg">Scan Walk-In QR / NFC Card</span>
              </button>
            )}

            {/* Mobile menu toggle */}
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 text-slate-500 hover:text-slate-900"
              aria-label="Open menu"
            >
              <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
          </nav>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-page-margin py-gutter-xl flex flex-col gap-gutter-lg">
        {children}
      </main>

      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 w-72 bg-surface-lowest border-r border-slate-200 transform transition-transform duration-200 lg:hidden',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}
        aria-label="Mobile navigation"
      >
        <div className="flex flex-col h-full">
          <div className="flex items-center justify-between h-16 px-gutter-md border-b border-slate-200">
            <div className="flex items-center gap-gutter-sm">
              <Logo className="h-8 w-8" />
              <span className="font-title text-title-lg text-slate-900">Rural Vitals</span>
            </div>
            <button
              onClick={() => setSidebarOpen(false)}
              className="p-2 text-slate-500 hover:text-slate-900"
              aria-label="Close sidebar"
            >
              <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <nav className="flex-1 p-gutter-md space-y-1 overflow-y-auto" role="navigation" aria-label="Dashboard">
            {userRole === 'DOCTOR' && doctorNavItems.map((item) => {
              const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setSidebarOpen(false)}
                  className={cn(
                    'flex items-center gap-gutter-md px-gutter-md py-gutter-sm rounded-md text-label-md font-label transition-colors',
                    isActive
                      ? 'bg-primary-soft text-primary'
                      : 'text-slate-600 hover:bg-surface-container hover:text-slate-900'
                  )}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span className="text-label-lg">{item.label}</span>
                </Link>
              );
            })}
            {userRole === 'ADMIN' && adminNavItems.map((item) => {
              const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setSidebarOpen(false)}
                  className={cn(
                    'flex items-center gap-gutter-md px-gutter-md py-gutter-sm rounded-md text-label-md font-label transition-colors',
                    isActive
                      ? 'bg-primary-soft text-primary'
                      : 'text-slate-600 hover:bg-surface-container hover:text-slate-900'
                  )}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span className="text-label-lg">{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="p-gutter-md border-t border-slate-200">
            <div className="flex items-center gap-gutter-md px-gutter-md py-gutter-sm">
              <div className="h-10 w-10 rounded-full bg-primary-soft flex items-center justify-center text-primary font-label text-title-md">
                {userName.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-label text-label-lg text-slate-900 truncate">{userName}</p>
                <p className="text-label-md text-slate-500 capitalize">{userRole.toLowerCase()}</p>
              </div>
            </div>
            <button
              onClick={onLogout}
              className="w-full mt-gutter-md flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm font-label text-label-lg text-slate-600 hover:text-slate-900 hover:bg-surface-container rounded-md transition-colors"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              Sign Out
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}