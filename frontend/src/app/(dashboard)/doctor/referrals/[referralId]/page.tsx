'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ArrowLeft, MessageSquare, UserPlus, ArrowRightLeft, Eye, CheckCircle, XCircle, Flag, Pill, Loader2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CryptoSignatureBadge } from '@/components/common/CryptoSignatureBadge';
import { SmsDispatchDrawer } from '@/components/clinical/SmsDispatchDrawer';
import { RapidRxForm } from '@/components/form/rapid-rx-form';
import { useReferralDetail, useUpdateReferral } from '@/hooks/referral.hooks';
import { useCurrentUser } from '@/hooks/auth.hooks';
import { useSmsTemplates, useDispatchSms } from '@/hooks/sms.hooks';
import { userApi, facilityApi } from '@/api';
import { useQuery } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import type { User, Facility } from '@/types';

const tierBadgeVariant = (tier: string) =>
  tier === 'RED' ? 'news2-red' : tier === 'YELLOW' ? 'news2-yellow' : 'news2-green';

const statusBadgeVariant = (status: string) => {
  switch (status) {
    case 'OPEN':
      return 'warning';
    case 'IN_CONSULTATION':
      return 'primary';
    case 'COMPLETED':
      return 'success';
    case 'REASSIGNED':
      return 'news2-blue';
    case 'CANCELLED':
      return 'error';
    default:
      return 'default';
  }
};

type ReferralAction = 'ASSIGN' | 'REASSIGN' | 'MARK_SEEN' | 'OVERRIDE_TIER' | 'COMPLETE' | 'CANCEL';

const ACTION_SUCCESS_MESSAGES: Record<ReferralAction, string> = {
  ASSIGN: 'Referral assigned to you.',
  REASSIGN: 'Referral reassigned successfully.',
  MARK_SEEN: 'Referral marked in consultation.',
  OVERRIDE_TIER: 'Clinical tier updated.',
  COMPLETE: 'Referral marked completed.',
  CANCEL: 'Referral cancelled.',
};

const inputClass =
  'min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container';

export default function DoctorReferralPage({ params }: { params: { referralId: string } }) {
  const referralId = params.referralId;
  const [smsDrawerOpen, setSmsDrawerOpen] = useState(false);
  const [rxOpen, setRxOpen] = useState(false);
  const [overrideTier, setOverrideTier] = useState<'RED' | 'YELLOW' | 'GREEN' | ''>('');
  const [overrideReason, setOverrideReason] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [assignmentAlert, setAssignmentAlert] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [reassignModalOpen, setReassignModalOpen] = useState(false);
  const [reassignDoctorId, setReassignDoctorId] = useState('');
  const [reassignFacilityId, setReassignFacilityId] = useState('');
  const [reassignReason, setReassignReason] = useState('');

  const { data: doctorsData } = useQuery({
    queryKey: ['users', { role: 'DOCTOR' }],
    queryFn: () => userApi.listUsers({ role: 'DOCTOR', limit: 100 }),
  });

  const { data: facilitiesData } = useQuery({
    queryKey: ['facilities'],
    queryFn: () => facilityApi.listFacilities(),
  });

  const doctors: User[] = doctorsData ?? [];
  const facilities: Facility[] = facilitiesData ?? [];

  const { user } = useCurrentUser();
  const { data: referral } = useReferralDetail(referralId);
  const updateReferralMutation = useUpdateReferral();
  const { data: smsTemplates } = useSmsTemplates();
  const dispatchSms = useDispatchSms();

  const r = referral;

  // Reset doctor selection when the target facility changes so mismatched
  // (doctor, facility) pairs cannot be submitted.
  useEffect(() => {
    setReassignDoctorId('');
  }, [reassignFacilityId]);

  const handleAction = async (action: ReferralAction) => {
    if (!r) return;
    setActionLoading(action);
    setAssignmentAlert(null);
    try {
      const data: {
        action: ReferralAction;
        assignedDoctorId?: string;
        toFacilityId?: string;
        effectiveTier?: 'RED' | 'YELLOW' | 'GREEN';
        overrideReason?: string;
        reason?: string;
      } = { action };
      if (action === 'ASSIGN' && user?.userId) data.assignedDoctorId = user.userId;
      if (action === 'REASSIGN' && reassignDoctorId) data.assignedDoctorId = reassignDoctorId;
      if (action === 'REASSIGN' && reassignFacilityId) data.toFacilityId = reassignFacilityId;
      if (action === 'REASSIGN' && reassignReason.trim()) data.reason = reassignReason.trim();
      if (action === 'OVERRIDE_TIER' && overrideTier) {
        data.effectiveTier = overrideTier;
        data.overrideReason = overrideReason.trim();
      }
      await updateReferralMutation.mutateAsync({ id: r.referralId, data });
      setAssignmentAlert({
        type: 'success',
        message: ACTION_SUCCESS_MESSAGES[action],
      });
      if (action === 'OVERRIDE_TIER') {
        setOverrideTier('');
        setOverrideReason('');
      }
      if (action === 'REASSIGN') {
        setReassignModalOpen(false);
        setReassignDoctorId('');
        setReassignFacilityId('');
        setReassignReason('');
      }
    } catch (e: unknown) {
      const err = e as { message?: string };
      setAssignmentAlert({
        type: 'error',
        message: err?.message ?? `Failed to ${action.toLowerCase()} referral`,
      });
    } finally {
      setActionLoading(null);
    }
  };

  if (!r) {
    return (
      <div className="flex items-center justify-center min-h-[400px] text-on-surface-variant">
        <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading referral…
      </div>
    );
  }

  // Target facility for reassignment: selected facility, else the referral's current target.
  const targetFacilityId = reassignFacilityId || r.toFacility.facilityId;
  const targetFacility = facilities.find((f) => f.facilityId === targetFacilityId);
  const targetFacilityName = targetFacility?.name ?? 'Unassigned facility';
  const isTransferringFacility = !!reassignFacilityId;

  // Defensive facility-id read: backend may return snake_case `facility_id`,
  // camelCase `facilityId`, or nested `facility.id`.
  function getDoctorFacilityId(doctor: User): string | null {
    return (
      (doctor as { facility_id?: string }).facility_id ??
      doctor.facilityId ??
      (doctor as { facility?: { id?: string } | null }).facility?.id ??
      null
    );
  }

  // Filter doctors to the target facility. Exclude the currently assigned doctor
  // only when there is at least one *other* doctor at that facility (otherwise
  // this is a facility-only transfer with no doctor to pick).
  const doctorsAtTarget = doctors.filter((d) => getDoctorFacilityId(d) === targetFacilityId);
  const assignedDoctorId = r.assignedDoctorId;
  const hasOtherDoctor = doctorsAtTarget.some((d) => d.userId !== assignedDoctorId);

  const eligibleDoctors = hasOtherDoctor
    ? doctorsAtTarget.filter((d) => d.userId !== assignedDoctorId)
    : [];

  const vitals = r.vitals;
  const spo2 = vitals?.spo2_pct;
  const hr = vitals?.heart_rate_bpm;
  const temp = vitals?.body_temp_c;
  const bpSys = vitals?.systolic_bp_mmhg;
  const bpDia = vitals?.diastolic_bp_mmhg;
  const rr = vitals?.rr;
  const acvpu = vitals?.acvpu;
  const o2 = vitals?.o2Therapy;
  const sqi = vitals?.signal_quality_idx;
  const bpSource = vitals?.bp_source;

  const acvpuNormalized = (acvpu ?? '').toUpperCase();
  const isUnresponsive = acvpuNormalized === 'U' || acvpuNormalized === 'UNRESPONSIVE';
  const isAltered = acvpuNormalized === 'V' || acvpuNormalized === 'P' || acvpuNormalized === 'C' || acvpuNormalized === 'VOICE' || acvpuNormalized === 'PAIN' || acvpuNormalized === 'CONFUSION';

  const cryptoStatus =
    r.signatureVerified === true
      ? 'verified'
      : r.signatureVerified === false
        ? 'failed'
        : 'pending';

  const hasSmsConsent = Boolean(r.patient.smsConsent && r.patient.phoneOwnership !== 'NONE');

  const vitalsGrid: { label: string; value: string; note: string; tone: 'red' | 'yellow' | 'neutral' }[] = [
    {
      label: 'SpO₂',
      value: spo2 != null ? `${spo2}%` : '—',
      note: spo2 != null ? (spo2 <= 91 ? 'Critical (≤91%)' : spo2 <= 93 ? 'Low (92–93%)' : spo2 <= 95 ? 'Borderline' : 'Normal') : 'No data',
      tone: spo2 != null && spo2 <= 91 ? 'red' : spo2 != null && spo2 <= 95 ? 'yellow' : 'neutral',
    },
    {
      label: 'Heart Rate',
      value: hr != null ? `${hr} bpm` : '—',
      note:
        hr != null
          ? hr <= 40
            ? 'Bradycardia'
            : hr <= 50
              ? 'Low HR'
              : hr >= 131
                ? 'Tachycardia'
                : hr > 110
                  ? 'Tachycardia'
                  : 'Normal'
          : 'No data',
      tone:
        hr != null && (hr <= 40 || hr >= 131)
          ? 'red'
          : hr != null && (hr <= 50 || hr > 110)
            ? 'yellow'
            : 'neutral',
    },
    {
      label: 'Temperature',
      value: temp != null ? `${temp} °C` : '—',
      note:
        temp != null
          ? temp <= 35
            ? 'Hypothermia'
            : temp <= 36
              ? 'Low Temp'
              : temp >= 39.1
                ? 'High Fever'
                : temp > 38
                  ? 'Fever'
                  : 'Normal'
          : 'No data',
      tone:
        temp != null && (temp <= 35 || temp >= 39.1)
          ? 'red'
          : temp != null && (temp <= 36 || temp > 38)
            ? 'yellow'
            : 'neutral',
    },
    {
      label: 'Blood Pressure',
      value: bpSys != null && bpDia != null ? `${bpSys}/${bpDia}` : '—',
      note: bpSource === 'BLE_GATT_0x1810' ? 'mmHg · BLE Cuff' : bpSource === 'MANUAL_CUFF_ENTRY' ? 'mmHg · Manual' : 'mmHg',
      tone:
        bpSys != null && (bpSys <= 90 || bpSys >= 220)
          ? 'red'
          : bpSys != null && bpSys <= 100
            ? 'yellow'
            : 'neutral',
    },
    {
      label: 'Resp Rate',
      value: rr != null ? `${rr} /min` : '—',
      note:
        rr != null
          ? rr <= 8
            ? 'Bradypnea'
            : rr <= 11
              ? 'Low RR'
              : rr >= 25
                ? 'Tachypnea'
                : rr >= 21
                  ? 'Elevated RR'
                  : 'Normal'
          : 'No data',
      tone:
        rr != null && (rr <= 8 || rr >= 25)
          ? 'red'
          : rr != null && (rr <= 11 || rr >= 21)
            ? 'yellow'
            : 'neutral',
    },
    {
      label: 'ACVPU',
      value: acvpu ?? '—',
      note: `SQI: ${sqi ?? '—'}/100`,
      tone: isUnresponsive ? 'red' : isAltered ? 'yellow' : 'neutral',
    },
    { label: 'O₂ Therapy', value: o2 != null ? (o2 ? 'Yes' : 'No') : '—', note: o2 ? 'Supplemental' : 'Room Air', tone: o2 ? 'red' : 'neutral' },
  ];

  return (
    <div className="flex flex-col gap-gutter-lg print:hidden">
      {/* Persistent Top Referral Header Bar */}
      <header className="bg-surface-lowest border-b border-outline relative z-10">
        <div className="max-w-7xl mx-auto px-page-margin py-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
          <div className="flex flex-wrap items-center gap-gutter-md">
            <Link
              href="/doctor"
              aria-label="Back to Patient Roll"
              className="inline-flex items-center justify-center gap-gutter-xs min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-label transition-colors duration-state-change ease-state-change hover:bg-surface-container"
            >
              <ArrowLeft className="h-5 w-5" />
              <span className="text-label-lg">Roll</span>
            </Link>

            <div className="flex flex-col">
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">ID: {r.referralId}</span>
                <h1 className="font-title text-title-lg text-on-surface">{r.patient.fullName}</h1>
                <span className="text-body-md text-on-surface-variant">
                  {r.patient.ageYears ? `${r.patient.ageYears} yrs` : '—'} · {r.patient.sex} · {r.patient.villageName || '—'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <Badge variant={tierBadgeVariant(r.effectiveTier)} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full">
                  <span className="material-symbols-outlined text-label-md" aria-hidden="true">
                    {r.effectiveTier === 'RED' ? 'emergency' : r.effectiveTier === 'YELLOW' ? 'warning' : 'check_circle'}
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums">
                    {r.effectiveTier} — NEWS2: {r.news2TotalScore}
                  </span>
                </Badge>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  Referred {new Date(r.referredAt).toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-gutter-md">
            <Button variant="outline" onClick={() => setSmsDrawerOpen(true)}>
              <MessageSquare className="h-5 w-5 mr-2" />
              Dispatch SMS
            </Button>
          </div>
        </div>
      </header>

      {/* Main 2-Column Clinical Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-page-margin py-gutter-lg grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Left Column: Referral Details & Vitals */}
        <section aria-label="Referral Details and Vitals" className="lg:col-span-7 flex flex-col gap-gutter-card">
          <Card variant="outlined" className="p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-title text-title-lg text-on-surface">Referral Details</h2>
              <Badge variant={tierBadgeVariant(r.effectiveTier)}>{r.effectiveTier}</Badge>
            </header>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-gutter-md">
              <div>
                <p className="font-label text-label-md text-on-surface-variant">Patient</p>
                <p className="text-on-surface">{r.patient.fullName}</p>
              </div>
              <div>
                <p className="font-label text-label-md text-on-surface-variant">Patient ID</p>
                <p className="font-mono text-mono-sm text-on-surface">{r.patientId}</p>
              </div>
              <div>
                <p className="font-label text-label-md text-on-surface-variant">From Facility</p>
                <p className="text-on-surface">{r.fromFacility.name}</p>
              </div>
              <div>
                <p className="font-label text-label-md text-on-surface-variant">To Facility</p>
                <p className="text-on-surface">{r.toFacility.name}</p>
              </div>
              <div className="md:col-span-2">
                <p className="font-label text-label-md text-on-surface-variant">Assigned Doctor</p>
                <p className="text-on-surface">{r.assignedDoctorName ?? 'Not assigned'}</p>
              </div>
              <div>
                <p className="font-label text-label-md text-on-surface-variant">Initial Tier</p>
                <Badge variant={tierBadgeVariant(r.initialTier)}>{r.initialTier}</Badge>
              </div>
              <div>
                <p className="font-label text-label-md text-on-surface-variant">Status</p>
                <Badge variant={statusBadgeVariant(r.status)}>{r.status.replace('_', ' ')}</Badge>
              </div>
            </div>

            {r.overrideReason && (
              <div className="bg-warning-container border border-warning-accent rounded-md p-gutter-md">
                <p className="font-label text-label-md text-on-warning-container mb-gutter-xs">
                  {r.status === 'REASSIGNED' ? 'Reassignment Reason' : 'Clinical / Handoff Reason'}
                </p>
                <p className="text-body-md text-on-warning-container">{r.overrideReason}</p>
              </div>
            )}

            <div className="flex items-center gap-gutter-md pt-gutter-md border-t border-outline">
              <CryptoSignatureBadge
                status={cryptoStatus}
                keyId={r.deviceId ?? undefined}
                timestamp={vitals?.measured_at ? new Date(vitals.measured_at).getTime() : undefined}
              />
              <span className="text-body-md text-on-surface-variant">ECDSA P-256 provenance</span>
            </div>
          </Card>

          {/* Vitals Breakdown Grid */}
          <Card variant="outlined" className="p-gutter-lg flex flex-col gap-gutter-md">
            <h2 className="font-title text-title-lg text-on-surface">NEWS2 Vitals Breakdown</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-gutter-md">
              {vitalsGrid.map((v) => (
                <div
                  key={v.label}
                  className={cn(
                    'rounded p-gutter-md flex flex-col gap-gutter-xs border',
                    v.tone === 'red'
                      ? 'bg-danger-container border-danger'
                      : v.tone === 'yellow'
                        ? 'bg-warning-container border-warning-accent'
                        : 'bg-surface-container border-outline',
                  )}
                >
                  <span
                    className={cn(
                      'font-label text-label-md',
                      v.tone === 'red' ? 'text-on-danger-container' : v.tone === 'yellow' ? 'text-on-warning-container' : 'text-on-surface-variant',
                    )}
                  >
                    {v.label}
                  </span>
                  <span
                    className={cn(
                      'font-mono text-mono-lg tabular-nums',
                      v.tone === 'red' ? 'text-on-danger-container' : v.tone === 'yellow' ? 'text-on-warning-container' : 'text-on-surface',
                    )}
                  >
                    {v.value}
                  </span>
                  <span
                    className={cn(
                      'font-mono text-mono-sm tabular-nums',
                      v.tone === 'red' ? 'text-on-danger-container' : v.tone === 'yellow' ? 'text-on-warning-container' : 'text-on-surface-variant',
                    )}
                  >
                    {v.note}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </section>

        {/* Right Column: Resolution Actions */}
        <section aria-label="Referral Resolution Actions" className="lg:col-span-5 flex flex-col gap-gutter-card">
          <Card variant="outlined" className="p-gutter-lg flex flex-col gap-gutter-md">
            <h2 className="font-title text-title-lg text-on-surface">Resolution Actions</h2>

            <div className="border-b border-outline pb-gutter-md flex flex-col gap-gutter-sm">
              <p className="font-label text-label-md text-on-surface-variant">Case Assignment</p>
              {assignmentAlert && (
                <div
                  className={cn(
                    'p-gutter-md rounded-md font-label text-label-md flex items-center gap-gutter-sm gap-gutter-md',
                    assignmentAlert.type === 'success'
                      ? 'bg-success-container border border-primary text-on-success-container'
                      : 'bg-danger-container border border-danger text-on-danger-container',
                  )}
                  role="alert"
                >
                  {assignmentAlert.type === 'success' ? (
                    <CheckCircle className="h-5 w-5" />
                  ) : (
                    <XCircle className="h-5 w-5" />
                  )}
                  {assignmentAlert.message}
                </div>
              )}
              <div className="flex flex-col sm:flex-row gap-gutter-sm">
                <Button
                  variant={r.status === 'OPEN' ? 'primary' : 'secondary'}
                  className="flex-1"
                  onClick={() => void handleAction('ASSIGN')}
                  disabled={actionLoading === 'ASSIGN' || r.status !== 'OPEN'}
                >
                  {actionLoading === 'ASSIGN' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <UserPlus className="h-4 w-4 mr-2" />}
                  Assign to Me
                </Button>
                <Button
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setReassignModalOpen(true)}
                  disabled={actionLoading === 'REASSIGN' || r.status === 'COMPLETED' || r.status === 'CANCELLED'}
                >
                  {actionLoading === 'REASSIGN' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ArrowRightLeft className="h-4 w-4 mr-2" />}
                  Reassign
                </Button>
              </div>
            </div>

            <div className="border-b border-outline py-gutter-md flex flex-col gap-gutter-sm">
              <p className="font-label text-label-md text-on-surface-variant">Consultation State</p>
              <div className="flex flex-col sm:flex-row gap-gutter-sm">
                <Button
                  variant={r.status === 'OPEN' || r.status === 'REASSIGNED' ? 'primary' : 'secondary'}
                  className="flex-1"
                  onClick={() => void handleAction('MARK_SEEN')}
                  disabled={actionLoading === 'MARK_SEEN' || !(r.status === 'OPEN' || r.status === 'REASSIGNED')}
                >
                  {actionLoading === 'MARK_SEEN' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Eye className="h-4 w-4 mr-2" />}
                  Mark In Consultation
                </Button>
                <Button
                  variant={r.status === 'IN_CONSULTATION' ? 'primary' : 'secondary'}
                  className="flex-1"
                  onClick={() => void handleAction('COMPLETE')}
                  disabled={actionLoading === 'COMPLETE' || r.status !== 'IN_CONSULTATION'}
                >
                  {actionLoading === 'COMPLETE' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <CheckCircle className="h-4 w-4 mr-2" />}
                  Complete
                </Button>
              </div>
              <Button
                variant="destructive"
                className="w-full"
                onClick={() => void handleAction('CANCEL')}
                disabled={actionLoading === 'CANCEL' || r.status === 'COMPLETED' || r.status === 'CANCELLED'}
              >
                {actionLoading === 'CANCEL' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <XCircle className="h-4 w-4 mr-2" />}
                Cancel Referral
              </Button>
            </div>

            <div className="border-b border-outline py-gutter-md flex flex-col gap-gutter-sm">
              <p className="font-label text-label-md text-on-surface-variant">
                Clinical Tier Override <span className="text-danger">(Mandatory Reason)</span>
              </p>
              <select
                value={overrideTier}
                onChange={(e) => setOverrideTier(e.target.value as 'RED' | 'YELLOW' | 'GREEN' | '')}
                className={inputClass}
              >
                <option value="">Select tier…</option>
                <option value="RED">Escalate to RED</option>
                <option value="YELLOW">Set to YELLOW</option>
                <option value="GREEN">De-escalate to GREEN</option>
              </select>
              <textarea
                rows={2}
                placeholder="Mandatory clinical justification (3–500 chars)…"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                className="p-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
              />
              <Button
                variant="outline"
                onClick={() => void handleAction('OVERRIDE_TIER')}
                disabled={actionLoading === 'OVERRIDE_TIER' || !overrideTier || overrideReason.trim().length < 3 || r.status === 'COMPLETED' || r.status === 'CANCELLED'}
              >
                {actionLoading === 'OVERRIDE_TIER' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Flag className="h-4 w-4 mr-2" />}
                Override Tier
              </Button>
            </div>

            <div className="pt-gutter-md flex flex-col gap-gutter-sm">
              <p className="font-label text-label-md text-on-surface-variant">Rapid Prescription</p>
              <Button
                variant="primary"
                onClick={() => setRxOpen(true)}
                disabled={r.status === 'COMPLETED' || r.status === 'CANCELLED'}
              >
                <Pill className="h-4 w-4 mr-2" />
                Issue Prescription for This Encounter
              </Button>
              <p className="font-label text-label-md text-on-surface-variant text-center">
                Formulary search + 1-tap dosage chips + auto-print RX slip
              </p>
            </div>
          </Card>
        </section>
      </main>

      {/* Rapid Rx Modal */}
      {rxOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto print:hidden">
          <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-8">
            <header className="shrink-0 border-b px-6 py-4 flex items-center justify-between gap-gutter-md print:hidden">
              <h2 className="font-headline text-headline-md text-on-surface print:hidden">Rapid Prescription — {r.patient.fullName}</h2>
              <Button variant="ghost" size="icon" onClick={() => setRxOpen(false)} aria-label="Close" className="print:hidden">
                <XCircle className="h-5 w-5" />
              </Button>
            </header>
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              <RapidRxForm
                encounterId={r.encounterId}
                patientId={r.patientId}
                patientName={r.patient.fullName}
                patientAge={r.patient.ageYears}
                patientSex={r.patient.sex}
                referralId={r.referralId}
                smsConsent={hasSmsConsent}
                smsLanguage={r.patient.smsLanguage}
                onClose={() => setRxOpen(false)}
              />
            </div>
          </div>
        </div>
      )}

      {/* SMS Dispatch Drawer */}
      <SmsDispatchDrawer
        open={smsDrawerOpen}
        onOpenChange={setSmsDrawerOpen}
        templates={smsTemplates ?? []}
        patientId={r.patientId}
        encounterId={r.encounterId}
        referralId={r.referralId}
        onDispatch={async (data) => {
          await dispatchSms.mutateAsync({
            patientId: data.patientId,
            encounterId: data.encounterId,
            templateCode: data.templateCode,
            language: data.language,
          });
        }}
      />

      {/* Reassign Modal */}
      {reassignModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto print:hidden">
          <div className="w-full max-w-md bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden my-8 flex flex-col">
            <header className="bg-surface-lowest border-b border-outline px-6 py-4 flex items-center justify-between gap-gutter-md">
              <h2 className="font-title text-title-lg text-on-surface">Reassign Referral</h2>
              <Button variant="ghost" size="icon" onClick={() => setReassignModalOpen(false)} aria-label="Close">
                <XCircle className="h-5 w-5" />
              </Button>
            </header>
            <div className="p-6 space-y-gutter-lg">
              <div className="flex flex-col gap-gutter-xs">
                <label className="font-label text-label-md text-on-surface-variant">Assign To Doctor</label>
                <select
                  value={reassignDoctorId}
                  onChange={(e) => setReassignDoctorId(e.target.value)}
                  className={inputClass}
                  disabled={eligibleDoctors.length === 0}
                >
                  <option value="">Select a doctor…</option>
                  {eligibleDoctors.map((doctor) => (
                    <option key={doctor.userId} value={doctor.userId}>
                      {doctor.fullName} — {doctor.facilityName ?? 'Unassigned'}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-on-surface-variant mt-gutter-xs">
                  {targetFacilityName} · {eligibleDoctors.length} doctor{eligibleDoctors.length === 1 ? '' : 's'} available{!hasOtherDoctor ? ' — facility-only transfer' : ''}
                </p>
              </div>
              <div className="flex flex-col gap-gutter-xs">
                <label className="font-label text-label-md text-on-surface-variant">Reassign To Facility</label>
                <select
                  value={reassignFacilityId}
                  onChange={(e) => setReassignFacilityId(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Keep current facility</option>
                  {facilities.map((facility) => (
                    <option key={facility.facilityId} value={facility.facilityId}>
                      {facility.name} ({facility.tierLevel})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-gutter-xs">
                <label className="font-label text-label-md text-on-surface-variant">Handoff Note (optional)</label>
                <textarea
                  rows={3}
                  value={reassignReason}
                  onChange={(e) => setReassignReason(e.target.value)}
                  placeholder="Reason for reassignment…"
                  className="p-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
                />
              </div>
              <div className="flex flex-wrap items-center justify-end gap-gutter-md">
                <Button type="button" variant="outline" onClick={() => setReassignModalOpen(false)} className="print:hidden">
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => void handleAction('REASSIGN')}
                  disabled={
                    actionLoading === 'REASSIGN' ||
                    (isTransferringFacility ? !reassignFacilityId : !reassignDoctorId)
                  }
                  className="print:hidden"
                >
                  {actionLoading === 'REASSIGN' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ArrowRightLeft className="h-4 w-4 mr-2" />}
                  Confirm Reassign
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}