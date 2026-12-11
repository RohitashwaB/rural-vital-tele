'use client';

import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useReferralQueue } from '@/hooks/referral.hooks';
import { useCurrentUser } from '@/hooks/auth.hooks';
import type { ReferralSummary } from '@/types';

export default function DoctorPatientRollPage() {
  const [tierFilter, setTierFilter] = useState<'ALL' | 'RED' | 'YELLOW' | 'GREEN'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'OPEN' | 'IN_CONSULTATION' | 'COMPLETED' | 'REASSIGNED' | 'CANCELLED' | 'ALL'>('ALL');
  const { user } = useCurrentUser();
  const facilityId = user?.facilityId || 'uhc-04';
  const { data: queueData, isLoading } = useReferralQueue({ facilityId });

  const referrals = (Array.isArray(queueData) ? (queueData as ReferralSummary[]) : (queueData?.data ?? []));
  const total = (Array.isArray(queueData) ? queueData.length : (queueData?.meta?.total ?? 0));

  const redCount = referrals.filter((r) => r.effectiveTier === 'RED').length;
  const yellowCount = referrals.filter((r) => r.effectiveTier === 'YELLOW').length;
  const greenCount = referrals.filter((r) => r.effectiveTier === 'GREEN').length;

  const filteredReferrals = referrals.filter((referral: ReferralSummary) => {
    const matchTier = tierFilter === 'ALL' || referral.effectiveTier === tierFilter;
    const matchStatus = statusFilter === 'ALL' || referral.status === statusFilter;
    return matchTier && matchStatus;
  });

  const sortedReferrals = [...filteredReferrals].sort((a, b) => {
    const tierOrder = { RED: 0, YELLOW: 1, GREEN: 2 };
    const tierDiff = tierOrder[a.effectiveTier as keyof typeof tierOrder] - tierOrder[b.effectiveTier as keyof typeof tierOrder];
    if (tierDiff !== 0) return tierDiff;
    return new Date(a.referredAt).getTime() - new Date(b.referredAt).getTime();
  });

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Queue Controls: Severity & Status Filters */}
      <section aria-label="Queue Filters" className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-wrap items-end justify-between gap-gutter-lg">
        <div className="flex flex-col gap-gutter-xs">
          <h2 className="font-headline text-headline-md text-on-surface">Prioritized Patient Roll</h2>
          <p className="font-body text-body-md text-on-surface-variant tabular-nums" id="queue-summary">
            Showing {sortedReferrals.length} of {total} referrals · {redCount} Red · {yellowCount} Yellow · {greenCount} Green
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-md">
          <label className="flex flex-col gap-gutter-xs min-w-72">
            <span className="font-label text-label-md text-on-surface-variant">Severity Tier</span>
            <select
              id="tier-filter"
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value as 'ALL' | 'RED' | 'YELLOW' | 'GREEN')}
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="ALL">All Priorities (Red → Yellow → Green)</option>
              <option value="RED">Red Only (Critical)</option>
              <option value="YELLOW">Yellow Only (Urgent)</option>
              <option value="GREEN">Green Only (Standard)</option>
            </select>
          </label>

          <label className="flex flex-col gap-gutter-xs min-w-72">
            <span className="font-label text-label-md text-on-surface-variant">Referral Status</span>
            <select
              id="status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'OPEN' | 'IN_CONSULTATION' | 'COMPLETED' | 'REASSIGNED' | 'CANCELLED' | 'ALL')}
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="OPEN">Open</option>
              <option value="IN_CONSULTATION">In Consultation</option>
              <option value="COMPLETED">Completed</option>
              <option value="REASSIGNED">Reassigned</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="ALL">All Statuses</option>
            </select>
          </label>
        </div>
      </section>

      {/* Deterministic Severity Sections */}
      {isLoading && (
        <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
          Loading prioritized patient roll…
        </Card>
      )}
      <div id="patient-sections" className="flex flex-col gap-gutter-xl">
        {/* 1. RED SECTION (Pinned at Top) */}
        <section data-tier-section="RED" aria-labelledby="red-heading" className="flex flex-col gap-gutter-card">
          <div className="flex items-center justify-between gap-gutter-md">
            <h3 id="red-heading" className="font-headline text-headline-md text-danger">RED — Immediate Priority</h3>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {sortedReferrals.filter((r) => r.effectiveTier === 'RED').length} Patients
            </span>
          </div>

          {sortedReferrals.filter((r) => r.effectiveTier === 'RED').length === 0 ? (
            <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
              No RED tier patients in queue
            </Card>
          ) : (
            sortedReferrals.filter((r) => r.effectiveTier === 'RED').map((referral: ReferralSummary) => (
              <a
                key={referral.referralId}
                href={`/doctor/referrals/${referral.referralId}`}
                className="block bg-surface-lowest text-on-surface-lowest border border-outline border-l-8 border-l-danger rounded-md p-gutter-lg transition-colors duration-state-change ease-state-change hover:bg-primary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <header className="flex flex-wrap items-center justify-between gap-gutter-md mb-gutter-sm">
                  <div className="flex flex-wrap items-center gap-gutter-md">
                    <h4 className="font-title text-title-lg text-on-surface">{referral.patient.fullName}</h4>
                    <span className="font-body text-body-md text-on-surface-variant">
                      {referral.patient.ageYears ? `${referral.patient.ageYears} yrs` : ''} · {referral.patient.sex} · {referral.patient.villageName}
                    </span>
                  </div>
                  <Badge variant="news2-red" className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs bg-danger text-on-danger rounded-full">
                    <span className="material-symbols-outlined text-label-lg" aria-hidden="true">emergency</span>
                    <span className="font-mono text-mono-md tabular-nums">RED — NEWS2: {referral.news2TotalScore}</span>
                  </Badge>
                </header>
                <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                  <span className="font-mono text-mono-md text-danger tabular-nums">
                    From: {referral.fromFacility.name} → {referral.toFacility.name}
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    Waiting {Math.floor((Date.now() - new Date(referral.referredAt).getTime()) / 60000)} mins
                  </span>
                </div>
              </a>
            ))
          )}
        </section>

        {/* 2. YELLOW SECTION (Urgent) */}
        <section data-tier-section="YELLOW" aria-labelledby="yellow-heading" className="flex flex-col gap-gutter-card">
          <div className="flex items-center justify-between gap-gutter-md">
            <h3 id="yellow-heading" className="font-headline text-headline-md text-warning">YELLOW — Urgent Review</h3>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {sortedReferrals.filter((r) => r.effectiveTier === 'YELLOW').length} Patients
            </span>
          </div>

          {sortedReferrals.filter((r) => r.effectiveTier === 'YELLOW').length === 0 ? (
            <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
              No YELLOW tier patients in queue
            </Card>
          ) : (
            sortedReferrals.filter((r) => r.effectiveTier === 'YELLOW').map((referral: ReferralSummary) => (
              <a
                key={referral.referralId}
                href={`/doctor/referrals/${referral.referralId}`}
                className="block bg-surface-lowest text-on-surface-lowest border border-outline border-l-8 border-l-warning-accent rounded-md p-gutter-lg transition-colors duration-state-change ease-state-change hover:bg-primary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <header className="flex flex-wrap items-center justify-between gap-gutter-md mb-gutter-sm">
                  <div className="flex flex-wrap items-center gap-gutter-md">
                    <h4 className="font-title text-title-lg text-on-surface">{referral.patient.fullName}</h4>
                    <span className="font-body text-body-md text-on-surface-variant">
                      {referral.patient.ageYears ? `${referral.patient.ageYears} yrs` : ''} · {referral.patient.sex} · {referral.patient.villageName}
                    </span>
                  </div>
                  <Badge variant="news2-yellow" className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs bg-warning-container text-on-warning-container border border-warning-accent rounded-full">
                    <span className="material-symbols-outlined text-label-lg" aria-hidden="true">warning</span>
                    <span className="font-mono text-mono-md tabular-nums">YELLOW — NEWS2: {referral.news2TotalScore}</span>
                  </Badge>
                </header>
                <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                  <span className="font-mono text-mono-md text-warning tabular-nums">
                    From: {referral.fromFacility.name} → {referral.toFacility.name}
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    Waiting {Math.floor((Date.now() - new Date(referral.referredAt).getTime()) / 60000)} mins
                  </span>
                </div>
              </a>
            ))
          )}
        </section>

        {/* 3. GREEN SECTION (Standard) */}
        <section data-tier-section="GREEN" aria-labelledby="green-heading" className="flex flex-col gap-gutter-card">
          <div className="flex items-center justify-between gap-gutter-md">
            <h3 id="green-heading" className="font-headline text-headline-md text-primary">GREEN — Standard Queue</h3>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {sortedReferrals.filter((r) => r.effectiveTier === 'GREEN').length} Patients
            </span>
          </div>

          {sortedReferrals.filter((r) => r.effectiveTier === 'GREEN').length === 0 ? (
            <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
              No GREEN tier patients in queue
            </Card>
          ) : (
            sortedReferrals.filter((r) => r.effectiveTier === 'GREEN').map((referral: ReferralSummary) => (
              <a
                key={referral.referralId}
                href={`/doctor/referrals/${referral.referralId}`}
                className="block bg-surface-lowest text-on-surface-lowest border border-outline border-l-8 border-l-primary rounded-md p-gutter-lg transition-colors duration-state-change ease-state-change hover:bg-primary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <header className="flex flex-wrap items-center justify-between gap-gutter-md mb-gutter-sm">
                  <div className="flex flex-wrap items-center gap-gutter-md">
                    <h4 className="font-title text-title-lg text-on-surface">{referral.patient.fullName}</h4>
                    <span className="font-body text-body-md text-on-surface-variant">
                      {referral.patient.ageYears ? `${referral.patient.ageYears} yrs` : ''} · {referral.patient.sex} · {referral.patient.villageName}
                    </span>
                  </div>
                  <Badge variant="news2-green" className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs bg-news2-green text-on-news2-green rounded-full">
                    <span className="material-symbols-outlined text-label-lg" aria-hidden="true">check_circle</span>
                    <span className="font-mono text-mono-md tabular-nums">GREEN — NEWS2: {referral.news2TotalScore}</span>
                  </Badge>
                </header>
                <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                  <span className="font-mono text-mono-md text-on-surface-variant tabular-nums">
                    From: {referral.fromFacility.name} → {referral.toFacility.name}
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    Waiting {Math.floor((Date.now() - new Date(referral.referredAt).getTime()) / 60000)} mins
                  </span>
                </div>
              </a>
            ))
          )}
        </section>
      </div>
    </div>
  );
}