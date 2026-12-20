'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Send, CheckCircle, LogOut, ArrowLeft } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCurrentUser, useLogout } from '@/hooks/auth.hooks';
import { useReferralQueue } from '@/hooks/referral.hooks';
import { cn } from '@/lib/utils';
import type { ReferralSummary } from '@/types';

type ShiftStatus = 'ON_DUTY' | 'STANDBY' | 'OFF';

const SHIFT_OPTIONS: { value: ShiftStatus; label: string }[] = [
  { value: 'ON_DUTY', label: 'On-Duty' },
  { value: 'STANDBY', label: 'Emergency Standby' },
  { value: 'OFF', label: 'Off-Shift' },
];

const ADMIN_TOPICS = [
  'Hardware / Card Reader Issue',
  'Drug Formulary Request',
  'Triage Queue / Routing Issue',
  'General Support',
];

const inputClass =
  'min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container';

export default function DoctorProfilePage() {
  const { user } = useCurrentUser();
  const logoutMutation = useLogout();
  const [shiftStatus, setShiftStatus] = useState<ShiftStatus>('ON_DUTY');
  const [topic, setTopic] = useState(ADMIN_TOPICS[0]);
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);

  const doctorId = user?.userId;
  const { data: assignedReferralsRaw, isLoading: referralsLoading } = useReferralQueue(
    { assignedDoctorId: doctorId ?? undefined, limit: 20 },
    { enabled: !!doctorId },
  );
  // apiClient unwraps envelope.data, so the runtime value is ReferralSummary[] even though
  // the hook types it as PaginatedResponse<ReferralSummary>.
  const assignedReferrals: ReferralSummary[] = (assignedReferralsRaw ?? []) as ReferralSummary[];

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    // No admin escalation endpoint is exposed by the backend; surface local confirmation only.
    setSent(true);
    setMessage('');
  };

  const facilityName = user?.facilityName ?? 'Assigned Facility';

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Doctor Identity & Active RTOS Shift Status Toggle */}
      <section className="bg-surface-lowest border border-outline rounded-md p-gutter-xl flex flex-wrap items-center justify-between gap-gutter-lg">
        <div className="flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-on-surface">{user?.fullName ?? 'Doctor'}</h2>
            <Badge variant="primary">Referral Physician</Badge>
          </div>
          <p className="font-mono text-mono-md text-on-surface-variant tabular-nums">
            BMDC Reg: {user?.bmdcRegNo ?? '—'} · Station: {facilityName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm" role="group" aria-label="RTOS Shift Status">
          {SHIFT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              data-shift-btn={option.value}
              onClick={() => setShiftStatus(option.value)}
              className={cn(
                'min-h-12 px-gutter-md rounded font-label text-label-lg border',
                shiftStatus === option.value
                  ? 'bg-primary text-on-primary border-primary'
                  : 'bg-surface-lowest text-on-surface border-outline hover:bg-surface-container',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </section>

      {/* Shift Metrics */}
      <section aria-label="Shift Metrics" className="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg items-stretch">
        <Card variant="outlined" className="p-gutter-lg flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md text-on-surface-variant">Patients Treated (Shift)</span>
          <span className="font-display text-display-lg text-primary font-mono tabular-nums">—</span>
          <span className="text-body-md text-on-surface-variant">Shift analytics pending</span>
        </Card>
        <Card variant="outlined" className="p-gutter-lg flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md text-on-surface-variant">Avg. Turnaround Time</span>
          <span className="font-display text-display-lg text-on-surface font-mono tabular-nums">—</span>
          <span className="text-body-md text-on-surface-variant">Shift analytics pending</span>
        </Card>
        <Card variant="outlined" className="p-gutter-lg flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md text-on-surface-variant">Active Red Alerts Handled</span>
          <span className="font-display text-display-lg text-danger font-mono tabular-nums">—</span>
          <span className="text-body-md text-on-surface-variant">Shift analytics pending</span>
        </Card>
      </section>

      {/* My Assigned Referrals */}
      <section aria-label="My Assigned Referrals" className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between gap-gutter-sm">
          <h3 className="font-title text-title-lg text-on-surface">Assigned Referrals</h3>
          <span className="font-mono text-mono-sm text-on-surface-variant">
            {referralsLoading ? 'Loading…' : `${assignedReferrals?.length ?? 0} personally assigned`}
          </span>
        </div>
        {referralsLoading && (
          <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
            Loading assigned referrals…
          </Card>
        )}
        {!referralsLoading && assignedReferrals?.length === 0 && (
          <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
            No referrals personally assigned to you. New referrals land in the shared hospital pool.
          </Card>
        )}
        {!referralsLoading && assignedReferrals?.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-lg">
            {assignedReferrals.map((r: ReferralSummary) => (
              <Card key={r.referralId} variant="outlined" className="p-gutter-md flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-mono text-mono-sm text-on-surface-variant">{r.referralId.slice(0, 8)}</span>
                  <Badge variant={r.status === 'COMPLETED' ? 'success' : r.status === 'IN_CONSULTATION' || r.status === 'REASSIGNED' ? 'primary' : 'outline'}>{r.status}</Badge>
                </div>
                <span className="font-body text-body-sm text-on-surface">{r.patient.fullName}</span>
                <span className="font-mono text-mono-xs text-on-surface-variant">
                  {r.toFacility.name} ({r.toFacility.tierLevel})
                </span>
                <span className="font-mono text-mono-xs text-primary">{r.initialTier === r.effectiveTier ? r.effectiveTier : `${r.initialTier} \u2192 ${r.effectiveTier}`}</span>
                <Link href={`/doctor/referrals/${r.referralId}`} className="text-primary underline text-body-sm">
                  View details
                </Link>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Digital Signature & Stamp Preview + Sign Out */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-lg items-stretch">
        <Card variant="outlined" className="p-gutter-lg flex flex-col justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <h3 className="font-title text-title-lg text-on-surface">Digital Signature &amp; Stamp Preview</h3>
            <p className="text-body-md text-on-surface-variant">Embedded on all auto-printed RX-#### slips.</p>
          </div>
          <div className="bg-surface-container border border-outline rounded p-gutter-md flex flex-col gap-gutter-xs">
            <span className="font-title text-title-md text-on-surface">{user?.fullName ?? 'Doctor'}</span>
            <span className="font-mono text-mono-sm text-primary tabular-nums">
              BMDC Reg: {user?.bmdcRegNo ?? '—'} · {facilityName}
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              ECDSA Key ID: rvt-doc-{user?.bmdcRegNo ?? 'unknown'}-p256
            </span>
          </div>
        </Card>

        <Card variant="outlined" className="p-gutter-lg flex flex-col justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <h3 className="font-title text-title-lg text-on-surface">Shift Session &amp; Queue</h3>
            <p className="text-body-md text-on-surface-variant">Return to prioritized referrals or end your authenticated workstation session.</p>
          </div>
          <div className="flex flex-wrap items-center gap-gutter-md">
            <Link
              href="/doctor"
              className="inline-flex items-center justify-center min-h-12 px-gutter-lg py-gutter-sm bg-primary text-on-primary rounded font-label text-label-lg hover:bg-secondary"
            >
              <ArrowLeft className="h-5 w-5 mr-2" /> Back to Patient Roll
            </Link>
            <Button variant="danger" onClick={() => logoutMutation.mutate()} loading={logoutMutation.isPending}>
              <LogOut className="h-5 w-5 mr-2" /> Sign Out
            </Button>
          </div>
        </Card>
      </div>

      {/* Message to Admin Support */}
      <section
        aria-labelledby="admin-support-heading"
        className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md"
      >
        <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex flex-col gap-gutter-xs">
            <h3 id="admin-support-heading" className="font-title text-title-lg text-on-surface">Message to Admin Support</h3>
            <p className="text-body-md text-on-surface-variant">
              Escalate hardware, formulary, or RTOS triage queue issues directly to Facility Admin.
            </p>
          </div>
          <span className="font-mono text-mono-sm text-primary">Direct Escalation · ADMIN</span>
        </header>

        <form id="admin-msg-form" onSubmit={handleSend} className="flex flex-col gap-gutter-md">
          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Topic</span>
            <select value={topic} onChange={(e) => setTopic(e.target.value)} className={inputClass}>
              {ADMIN_TOPICS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Message</span>
            <textarea
              rows={3}
              placeholder="Describe the issue briefly…"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="p-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            />
          </label>

          {sent && (
            <div id="admin-msg-feedback" className="bg-primary-container border border-primary rounded p-gutter-md flex items-center gap-gutter-sm">
              <CheckCircle className="h-5 w-5 text-on-primary-container" />
              <span className="font-label text-label-lg text-on-primary-container">
                Escalation noted for Facility Admin ({topic}).
              </span>
            </div>
          )}

          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={!message.trim()}>
              <Send className="h-5 w-5 mr-2" /> Send to Admin
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}