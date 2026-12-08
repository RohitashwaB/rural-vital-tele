'use client';

import { RoleGuard } from '@/components/common/RoleGuard';
import { useRouter, usePathname } from 'next/navigation';
import { useCurrentUser, useLogout } from '@/hooks/auth.hooks';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CardScannerModal } from '@/components/clinical/CardScannerModal';
import { RedAlertToastBanner } from '@/components/clinical/RedAlertToastBanner';
import { useRedAlertSocket } from '@/hooks/useRedAlertSocket';
import { useReferralQueue } from '@/hooks/referral.hooks';
import { useState, useCallback, useEffect } from 'react';
import type { ReferralSummary } from '@/types';

interface NavItem {
  href: string;
  label: string;
  icon: string;
  badge?: number;
}

const navItems: NavItem[] = [
  { href: '/doctor', label: 'Patient Roll', icon: 'local_hospital' },
  { href: '/doctor/profile', label: 'Personal', icon: 'person' },
];

export default function DoctorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isLoading } = useCurrentUser();
  const facilityId = user?.facilityId || 'uhc-04';
  const doctorId = user?.userId;
  const logoutMutation = useLogout();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [redAlert, setRedAlert] = useState<ReferralSummary | null>(null);

  const handleRedAlert = useCallback((referral: ReferralSummary) => {
    setRedAlert(referral);
  }, []);

  const { isConnected } = useRedAlertSocket({ facilityId, onRedAlert: handleRedAlert });

  const { data: queueData } = useReferralQueue({
    assignedDoctorId: doctorId ?? undefined,
    limit: 20,
  });

  // No authenticated session → send to login (not /unauthorized).
  useEffect(() => {
    if (!isLoading && !user) {
      router.push('/login');
    }
  }, [isLoading, user, router]);

  // Live count of referrals assigned to this doctor (badge count for the Personal tab).
  // `useReferralQueue` is typed as PaginatedResponse but apiClient unwraps `envelope.data`
  // to the referral array at runtime, so handle both shapes.
  const referralsList = Array.isArray(queueData)
    ? (queueData as ReferralSummary[])
    : (queueData?.data ?? []);
  const personalBadgeCount = referralsList.length;

  const handleLogout = () => {
    logoutMutation.mutate();
  };



  return (
    <RoleGuard allowedRoles={['DOCTOR']}>
      <div className="min-h-[1024px] flex flex-col">
        <header className="bg-surface-lowest border-b border-outline sticky top-0 z-30">
          <div className="max-w-6xl mx-auto px-page-margin py-gutter-md flex flex-wrap items-center justify-between gap-gutter-lg">
            <div className="flex items-center gap-gutter-md">
              <div className="w-11 h-11 rounded bg-primary text-on-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">local_hospital</span>
              </div>
              <div className="flex flex-col">
                <h1 className="font-title text-title-lg text-on-surface">{user?.facilityName || 'Char Rajibpur UHC'}</h1>
                <div className="flex items-center gap-gutter-sm">
                  <Badge variant="success" className="inline-flex items-center gap-gutter-xs">
                    <span className="material-symbols-outlined text-label-md" aria-hidden="true">{isConnected ? 'wifi' : 'wifi_off'}</span>
                    <span className="font-label text-label-md">{isConnected ? 'Online' : 'Offline'}</span>
                  </Badge>
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">WS /ws/alerts/{facilityId}</span>
                </div>
              </div>
            </div>

            <nav aria-label="Doctor Workstation Navigation" className="flex flex-wrap items-center gap-gutter-md">
              {navItems.map((item) => {
                const isActive = item.href === pathname;
                const badgeCount = item.label === 'Personal' ? personalBadgeCount : item.badge;
                return (
                  <Button
                    key={item.href}
                    variant={isActive ? 'primary' : 'secondary'}
                    onClick={() => router.push(item.href)}
                    className="inline-flex items-center justify-center gap-gutter-sm min-h-12 px-gutter-lg py-gutter-sm font-label rounded"
                  >
                    {item.icon && <span className="material-symbols-outlined text-title-md" aria-hidden="true">{item.icon}</span>}
                    <span className="text-label-lg">{item.label}</span>
                    {badgeCount && badgeCount > 0 && (
                      <Badge variant="numeric" className="inline-flex items-center justify-center min-w-6 h-6 px-gutter-sm">
                        <span className="font-mono text-mono-sm tabular-nums">{badgeCount}</span>
                      </Badge>
                    )}
                  </Button>
                );
              })}

              <Button variant="with-icon" id="open-scanner-btn" onClick={() => setScannerOpen(true)}>
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">qr_code_scanner</span>
                <span className="text-label-lg">Scan Walk-In QR / NFC Card</span>
              </Button>

              <Button variant="danger" onClick={handleLogout}>
                <span className="material-symbols-outlined text-label-lg mr-2" aria-hidden="true">logout</span>
                Logout
              </Button>
            </nav>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-page-margin py-gutter-xl">
          {redAlert && (
            <RedAlertToastBanner
              referral={redAlert}
              onDismiss={() => setRedAlert(null)}
              onView={() => router.push(`/doctor/referrals/${redAlert.referralId}`)}
            />
          )}
          {children}
        </main>

        <CardScannerModal
          open={scannerOpen}
          onOpenChange={setScannerOpen}
          onVerify={(result) => {
            if (result.valid) {
              console.log('Card verified:', result.payload);
            }
          }}
        />
      </div>
    </RoleGuard>
  );
}