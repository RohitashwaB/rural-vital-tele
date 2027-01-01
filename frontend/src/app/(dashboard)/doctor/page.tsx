'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useReferralQueue } from '@/hooks/referral.hooks';
import { useCurrentUser } from '@/hooks/auth.hooks';
import type { ReferralSummary } from '@/types';

type TierFilter = 'ALL' | 'RED' | 'YELLOW' | 'GREEN';
type StatusFilter = ReferralSummary['status'] | 'ALL';

const TIER_ORDER: Record<ReferralSummary['effectiveTier'], number> = {
  RED: 0,
  YELLOW: 1,
  GREEN: 2,
};

const TIER_CONFIG = [
  {
    tier: 'RED',
    headingId: 'red-heading',
    heading: 'RED \u2014 Immediate Priority',
    headingClass: 'text-danger',
    borderClass: 'border-l-danger',
    routeClass: 'text-danger',
    badgeVariant: 'news2-red',
    badgeClass: 'bg-danger text-on-danger',
    icon: 'emergency',
    emptyText: 'No RED tier patients in queue',
  },
  {
    tier: 'YELLOW',
    headingId: 'yellow-heading',
    heading: 'YELLOW \u2014 Urgent Review',
    headingClass: 'text-warning',
    borderClass: 'border-l-warning-accent',
    routeClass: 'text-warning',
    badgeVariant: 'news2-yellow',
    badgeClass: 'bg-warning-container text-on-warning-container border border-warning-accent',
    icon: 'warning',
    emptyText: 'No YELLOW tier patients in queue',
  },
  {
    tier: 'GREEN',
    headingId: 'green-heading',
    heading: 'GREEN \u2014 Standard Queue',
    headingClass: 'text-primary',
    borderClass: 'border-l-primary',
    routeClass: 'text-on-surface-variant',
    badgeVariant: 'news2-green',
    badgeClass: 'bg-news2-green text-on-news2-green',
    icon: 'check_circle',
    emptyText: 'No GREEN tier patients in queue',
  },
] as const;

function isResolved(status: ReferralSummary['status']): boolean {
  return status === 'COMPLETED' || status === 'CANCELLED';
}

function statusBadgeVariant(status: ReferralSummary['status']): 'success' | 'primary' | 'outline' {
  if (status === 'COMPLETED') return 'success';
  if (status === 'IN_CONSULTATION' || status === 'REASSIGNED') return 'primary';
  return 'outline';
}

function formatMins(total: number): string {
  return `${total} ${total === 1 ? 'min' : 'mins'}`;
}

function formatQueueTiming(referral: ReferralSummary): string {
  const referredMs = new Date(referral.referredAt).getTime();
  if (referral.status === 'COMPLETED') {
    if (referral.resolvedAt) {
      const totalMins = Math.max(0, Math.floor((new Date(referral.resolvedAt).getTime() - referredMs) / 60000));
      return `Completed in ${formatMins(totalMins)}`;
    }
    return 'Completed';
  }
  if (referral.status === 'CANCELLED') {
    return 'Cancelled';
  }
  if (referral.status === 'IN_CONSULTATION' && referral.seenAt) {
    const waitMins = Math.max(0, Math.floor((new Date(referral.seenAt).getTime() - referredMs) / 60000));
    return `In consultation (waited ${formatMins(waitMins)})`;
  }
  const waitingMins = Math.max(0, Math.floor((Date.now() - referredMs) / 60000));
  return `Waiting ${formatMins(waitingMins)}`;
}

export default function DoctorPatientRollPage() {
  const [tierFilter, setTierFilter] = useState<TierFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('OPEN');
  const { user } = useCurrentUser();
  const facilityId = user?.facilityId ?? '';
  // shortcut: caps queue at backend max 100 rows without pagination; add page controls if a facility exceeds 100 active referrals
  const { data: queueData, isLoading } = useReferralQueue(
    {
      facilityId: facilityId || undefined,
      status: statusFilter === 'ALL' ? undefined : statusFilter,
      tier: tierFilter === 'ALL' ? undefined : tierFilter,
      limit: 100,
    },
    { enabled: !!facilityId },
  );

  const referrals: ReferralSummary[] = Array.isArray(queueData)
    ? (queueData as ReferralSummary[])
    : (queueData?.data ?? []);
  const total = Array.isArray(queueData) ? queueData.length : (queueData?.meta?.total ?? 0);

  const redCount = referrals.filter((r) => r.effectiveTier === 'RED').length;
  const yellowCount = referrals.filter((r) => r.effectiveTier === 'YELLOW').length;
  const greenCount = referrals.filter((r) => r.effectiveTier === 'GREEN').length;

  const filteredReferrals = referrals.filter((referral) => {
    const matchTier = tierFilter === 'ALL' || referral.effectiveTier === tierFilter;
    const matchStatus = statusFilter === 'ALL' || referral.status === statusFilter;
    return matchTier && matchStatus;
  });

  const sortedReferrals = [...filteredReferrals].sort((a, b) => {
    const tierDiff = (TIER_ORDER[a.effectiveTier] ?? 9) - (TIER_ORDER[b.effectiveTier] ?? 9);
    if (tierDiff !== 0) return tierDiff;
    const resolvedDiff = Number(isResolved(a.status)) - Number(isResolved(b.status));
    if (resolvedDiff !== 0) return resolvedDiff;
    return new Date(a.referredAt).getTime() - new Date(b.referredAt).getTime();
  });

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Queue Controls: Severity & Status Filters */}
      <section aria-label="Queue Filters" className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-wrap items-end justify-between gap-gutter-lg">
        <div className="flex flex-col gap-gutter-xs">
          <h2 className="font-headline text-headline-md text-on-surface">Prioritized Patient Roll</h2>
          <p className="font-body text-body-md text-on-surface-variant tabular-nums" id="queue-summary">
            Showing {sortedReferrals.length} of {total} referrals {'\u00B7'} {redCount} Red {'\u00B7'} {yellowCount} Yellow {'\u00B7'} {greenCount} Green
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-md">
          <label className="flex flex-col gap-gutter-xs min-w-72">
            <span className="font-label text-label-md text-on-surface-variant">Severity Tier</span>
            <select
              id="tier-filter"
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value as TierFilter)}
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="ALL">{'All Priorities (Red \u2192 Yellow \u2192 Green)'}</option>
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
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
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
          {'Loading prioritized patient roll\u2026'}
        </Card>
      )}
      <div id="patient-sections" className="flex flex-col gap-gutter-xl">
        {TIER_CONFIG.map((cfg) => {
          const items = sortedReferrals.filter((r) => r.effectiveTier === cfg.tier);
          return (
            <section
              key={cfg.tier}
              data-tier-section={cfg.tier}
              aria-labelledby={cfg.headingId}
              className="flex flex-col gap-gutter-card"
            >
              <div className="flex items-center justify-between gap-gutter-md">
                <h3 id={cfg.headingId} className={`font-headline text-headline-md ${cfg.headingClass}`}>
                  {cfg.heading}
                </h3>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {items.length} {items.length === 1 ? 'Patient' : 'Patients'}
                </span>
              </div>

              {items.length === 0 ? (
                <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
                  {cfg.emptyText}
                </Card>
              ) : (
                items.map((referral) => {
                  const ageLabel =
                    referral.patient.ageYears !== null && referral.patient.ageYears !== undefined
                      ? `${referral.patient.ageYears} yrs`
                      : 'Age N/A';
                  const resolved = isResolved(referral.status);
                  return (
                    <Link
                      key={referral.referralId}
                      href={`/doctor/referrals/${referral.referralId}`}
                      className={`block bg-surface-lowest text-on-surface-lowest border border-outline border-l-8 ${cfg.borderClass} rounded-md p-gutter-lg transition-colors duration-state-change ease-state-change hover:bg-primary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${resolved ? 'opacity-75' : ''}`}
                    >
                      <header className="flex flex-wrap items-center justify-between gap-gutter-md mb-gutter-sm">
                        <div className="flex flex-wrap items-center gap-gutter-md">
                          <h4 className="font-title text-title-lg text-on-surface">{referral.patient.fullName}</h4>
                          <span className="font-body text-body-md text-on-surface-variant">
                            {ageLabel} {'\u00B7'} {referral.patient.sex} {'\u00B7'} {referral.patient.villageName || '\u2014'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-gutter-sm">
                          <Badge variant={statusBadgeVariant(referral.status)}>
                            {referral.status.replace(/_/g, ' ')}
                          </Badge>
                          <Badge
                            variant={cfg.badgeVariant}
                            className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full ${cfg.badgeClass}`}
                          >
                            <span className="material-symbols-outlined text-label-lg" aria-hidden="true">{cfg.icon}</span>
                            <span className="font-mono text-mono-md tabular-nums">
                              {cfg.tier} {'\u2014'} NEWS2: {referral.news2TotalScore}
                            </span>
                          </Badge>
                        </div>
                      </header>
                      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                        <span className={`font-mono text-mono-md tabular-nums ${cfg.routeClass}`}>
                          From: {referral.fromFacility.name} {'\u2192'} {referral.toFacility.name}
                        </span>
                        <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                          {formatQueueTiming(referral)}
                        </span>
                      </div>
                    </Link>
                  );
                })
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}