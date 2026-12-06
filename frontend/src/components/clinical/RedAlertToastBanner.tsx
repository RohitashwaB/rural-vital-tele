'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ReferralSummary } from '@/types';

interface RedAlertToastBannerProps {
  referral: ReferralSummary;
  onDismiss: () => void;
  onView: () => void;
  autoDismissMs?: number;
}

export function RedAlertToastBanner({ referral, onDismiss, onView, autoDismissMs = 10000 }: RedAlertToastBannerProps) {
  const [visible, setVisible] = useState(true);
  const [playSound, setPlaySound] = useState(false);

  useEffect(() => {
    setPlaySound(true);
    const timer = setTimeout(() => {
      setVisible(false);
      setTimeout(onDismiss, 300);
    }, autoDismissMs);
    return () => clearTimeout(timer);
  }, [autoDismissMs, onDismiss]);

  useEffect(() => {
    if (playSound) {
      const audio = new Audio('data:audio/wav;base64,UklGRnoGAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQoGAACBhYqFbF1fdJivrJBhNjVgodDbq2EcBj+a2/LDciUFLIHO8tiJNwgZaLvt559NEAxQp+PwtmMcBjiR1/LMeSwFJHfH8N2QQAoUXrTp66hVFApGn+DyvmwhBSuBzvLZiTYIG2m98OScTgwOUarm7blmGgU7k9n1unEiBC13yO/eizEIHWq+8+OWT');
      audio.volume = 0.5;
      audio.play().catch(() => {});
      setPlaySound(false);
    }
  }, [playSound]);

  if (!visible) return null;

  const patient = referral.patient;
  const fromFacility = referral.fromFacility;

  return (
    <div
      className={cn(
        'fixed top-4 left-1/2 -translate-x-1/2 z-[100] w-full max-w-4xl animate-slide-in',
        'bg-danger-container border border-danger rounded-md'
      )}
      role="alert"
      aria-live="assertive"
      aria-atomic="true"
    >
      <div className="p-gutter-lg">
        <div className="flex items-center gap-gutter-md">
          <div className="w-11 h-11 rounded-full bg-danger text-on-danger flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-headline-md" aria-hidden="true">emergency</span>
          </div>
          <div className="flex-1 flex flex-col gap-gutter-xs">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <span className="font-label text-label-lg text-on-danger-container">LIVE TRIAGE ALERT — NEW RED REFERRAL</span>
              <span className="font-mono text-mono-sm text-on-danger-container tabular-nums">Pinned #1 · Just now</span>
            </div>
            <p className="font-body text-body-md text-on-danger-container">
              {patient.fullName} ({referral.patientId}) — NEWS2: {referral.news2TotalScore} · {fromFacility.name}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-gutter-sm mt-gutter-md">
          <Button variant="secondary" size="sm" onClick={() => { setVisible(false); setTimeout(onDismiss, 300); }}>
            Acknowledge
          </Button>
          <Button variant="primary" size="sm" onClick={() => { onView(); setVisible(false); setTimeout(onDismiss, 300); }}>
            View Referral
          </Button>
        </div>
      </div>
    </div>
  );
}