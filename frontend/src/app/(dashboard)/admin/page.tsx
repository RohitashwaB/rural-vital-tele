'use client';

import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useHealthzQuery, useFacilitiesQuery, useGatewayRejectionsQuery } from '@/hooks/admin.hooks';
import type { Facility } from '@/types';

const REJECTION_CATEGORIES = [
  'INVALID_ECDSA_SIG',
  'REVOKED_DEVICE',
  'STALE_RULESET',
  'CLOCK_SKEW',
  'SCORE_MISMATCH',
  'INVALID_PAYLOAD',
] as const;

function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  if (days > 0) return `${days}d ${String(hours).padStart(2, '0')}h`;
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

function formatMemory(rssMb: number, heapUsedMb: number): string {
  if (!Number.isFinite(rssMb)) return '—';
  const rss = rssMb >= 1024 ? `${(rssMb / 1024).toFixed(2)} GB` : `${Math.round(rssMb)} MB`;
  const heap = Number.isFinite(heapUsedMb) ? `${Math.round(heapUsedMb)} MB` : '—';
  return `RSS: ${rss} · Heap: ${heap}`;
}

export default function AdminOverviewPage() {
  const { data: health } = useHealthzQuery();
  const { data: facilitiesData } = useFacilitiesQuery();
  const { data: rejectionsData } = useGatewayRejectionsQuery({ limit: 500 });

  const rejectionCounts: Record<string, number> = {};
  for (const category of REJECTION_CATEGORIES) rejectionCounts[category] = 0;
  for (const rejection of rejectionsData?.data ?? []) {
    const reason = rejection.rejectionReason;
    if (reason in rejectionCounts) {
      rejectionCounts[reason] = (rejectionCounts[reason] ?? 0) + 1;
    }
  }

  const dbConnected = (health?.database ?? '').toLowerCase() === 'connected' || (health?.database ?? '').toLowerCase() === 'up';
  const redisConnected = (health?.redis ?? '').toLowerCase() === 'connected' || (health?.redis ?? '').toLowerCase() === 'operational' || (health?.redis ?? '').toLowerCase() === 'up';

  const facilities = (facilitiesData?.data ?? []);
  const tierOrder = ['VILLAGE_CC', 'UNION_SUBCENTRE', 'UPAZILA_UHC', 'DISTRICT_HOSPITAL'];
  const tierLabels: Record<string, string> = {
    VILLAGE_CC: 'Village Community Clinic',
    UNION_SUBCENTRE: 'Union Subcentre',
    UPAZILA_UHC: 'Upazila Health Complex',
    DISTRICT_HOSPITAL: 'District Hospital',
  };
  const featuredFacilities = tierOrder
    .map((tier) => facilities.find((f) => f.tierLevel === tier))
    .filter((f): f is Facility => Boolean(f));

  return (
    <div className="flex flex-col gap-gutter-xl">
      {/* 1. Core Service Health */}
      <section aria-labelledby="health-heading" className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between gap-gutter-md">
          <h2 id="health-heading" className="font-headline text-headline-md text-on-surface">Core Service Health</h2>
          <span className="font-mono text-mono-sm text-on-surface-variant">GET /api/v1/healthz</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-card items-stretch">
          <Card variant="outlined" className="p-gutter-lg flex flex-col justify-between gap-gutter-sm">
            <span className="font-label text-label-md text-on-surface-variant">PostgreSQL</span>
            <span className={cn('font-title text-title-lg', dbConnected ? 'text-primary' : 'text-danger')}>
              {health ? (dbConnected ? 'Connected' : health.database) : 'Checking…'}
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {health ? `Status: ${health.status}` : 'Awaiting telemetry'}
            </span>
          </Card>

          <Card variant="outlined" className="p-gutter-lg flex flex-col justify-between gap-gutter-sm">
            <span className="font-label text-label-md text-on-surface-variant">Redis Cache</span>
            <span className={cn('font-title text-title-lg', redisConnected ? 'text-primary' : 'text-danger')}>
              {health ? (redisConnected ? 'Operational' : health.redis) : 'Checking…'}
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {health ? `Pub/Sub: ${health.redis}` : 'Awaiting telemetry'}
            </span>
          </Card>

          <Card variant="outlined" className="p-gutter-lg flex flex-col justify-between gap-gutter-sm">
            <span className="font-label text-label-md text-on-surface-variant">WebSocket Streams</span>
            <span className="font-title text-title-lg text-on-surface font-mono tabular-nums">
              {health ? `${health.websocketClients} Active` : '— Active'}
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {facilities.length} Facilities Online
            </span>
          </Card>

          <Card variant="outlined" className="p-gutter-lg flex flex-col justify-between gap-gutter-sm">
            <span className="font-label text-label-md text-on-surface-variant">Server Uptime</span>
            <span className="font-title text-title-lg text-on-surface font-mono tabular-nums">
              {health ? formatUptime(health.uptimeSeconds) : '—'}
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {health ? formatMemory(health.memory.rssMb, health.memory.heapUsedMb) : 'Mem: —'}
            </span>
          </Card>
        </div>
      </section>

      {/* 2. Facility Directory */}
      <section aria-labelledby="facilities-heading" className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <h2 id="facilities-heading" className="font-headline text-headline-md text-on-surface">Facility Directory</h2>
          <span className="font-mono text-mono-sm text-on-surface-variant">GET /api/v1/facilities</span>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-card">
          {featuredFacilities.length > 0 ? (
            featuredFacilities.map((facility) => (
              <Card variant="filled" key={facility.facilityId} className="p-gutter-md flex items-center justify-between gap-gutter-md">
                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-title text-title-md text-on-surface">{facility.name}</span>
                  <span className="font-body text-body-md text-on-surface-variant">
                    {tierLabels[facility.tierLevel] ?? facility.tierLevel} · {facility.upazila}, {facility.district}
                  </span>
                </div>
                <Badge variant={facility.isActive ? 'success' : 'error'}>{facility.isActive ? 'ACTIVE' : 'INACTIVE'}</Badge>
              </Card>
            ))
          ) : (
            <p className="font-body text-body-md text-on-surface-variant md:col-span-2">No active facilities reported.</p>
          )}
        </div>
      </section>

      {/* 3. Gateway Rejection Watch */}
      <section aria-labelledby="rejections-heading" className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <h2 id="rejections-heading" className="font-headline text-headline-md text-on-surface">Gateway Rejection Watch (24h)</h2>
          <span className="font-mono text-mono-sm text-on-surface-variant">sync_audit.gateway_rejections</span>
        </header>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-gutter-md">
          {REJECTION_CATEGORIES.map((category) => {
            const count = rejectionCounts[category] ?? 0;
            const isAlert = count > 0 && category === 'REVOKED_DEVICE';
            return (
              <Card
                key={category}
                variant={isAlert ? 'filled' : 'outlined'}
                className={cn('p-gutter-md flex flex-col gap-gutter-xs', isAlert && 'bg-danger-container border-danger')}
              >
                <span className={cn('font-mono text-mono-sm', isAlert ? 'text-on-danger-container' : 'text-on-surface-variant')}>{category}</span>
                <span className={cn('font-mono text-title-lg tabular-nums', isAlert ? 'text-on-danger-container' : 'text-on-surface')}>
                  {count}
                </span>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}