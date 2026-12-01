'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Volume2, X } from 'lucide-react';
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

  return (
    <div
      className={cn(
        'fixed top-4 right-4 z-[100] w-full max-w-md animate-slide-in',
        'bg-news2-red/95 border-2 border-news2-red rounded-xl shadow-2xl backdrop-blur-sm'
      )}
      role="alert"
      aria-live="assertive"
      aria-atomic="true"
    >
      <div className="p-4">
        <div className="flex items-start gap-3">
          <div className="flex-shrink-0 mt-0.5">
            <AlertTriangle className="h-6 w-6 text-white" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">RED ALERT - URGENT REFERRAL</h3>
              <button
                onClick={() => { setVisible(false); setTimeout(onDismiss, 300); }}
                className="flex-shrink-0 p-1 text-white/70 hover:text-white transition-colors"
                aria-label="Dismiss alert"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <div>
                <p className="text-white/70">Patient</p>
                <p className="font-medium text-white">{referral.patientName}</p>
              </div>
              <div>
                <p className="text-white/70">UID</p>
                <p className="font-medium text-white font-mono">{referral.patientUid}</p>
              </div>
              <div>
                <p className="text-white/70">From</p>
                <p className="font-medium text-white truncate">{referral.fromFacility}</p>
              </div>
              <div>
                <p className="text-white/70">Score</p>
                <p className="font-bold text-white">{referral.news2Score}</p>
              </div>
            </div>
            <p className="mt-2 text-xs text-white/80 truncate">{referral.chiefComplaint}</p>
          </div>
        </div>
        <div className="mt-3 flex gap-2">
          <button
            onClick={() => { onView(); setVisible(false); setTimeout(onDismiss, 300); }}
            className="flex-1 bg-white text-news2-red font-semibold py-2 px-4 rounded-lg hover:bg-white/90 transition-colors"
          >
            View Referral
          </button>
          <button
            onClick={() => { setVisible(false); setTimeout(onDismiss, 300); }}
            className="flex-1 border border-white/30 text-white font-semibold py-2 px-4 rounded-lg hover:bg-white/10 transition-colors"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}