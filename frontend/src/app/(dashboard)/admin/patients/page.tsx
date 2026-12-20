'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { usePatients } from '@/hooks/patient.hooks';
import { useFacilitiesQuery, useUsersQuery } from '@/hooks/admin.hooks';
import type { Facility, Patient, User } from '@/types';

const PAGE_LIMIT = 50;

function computeAgeYears(dobIso: string): number | null {
  const dob = new Date(dobIso);
  if (Number.isNaN(dob.getTime()) || dob.getUTCFullYear() < 1900) return null;
  const now = new Date();
  let years = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) {
    years -= 1;
  }
  return years >= 0 ? years : null;
}

function formatBloodGroup(value: Patient['bloodGroup']): string | null {
  if (!value || value === 'UNKNOWN') return null;
  return value.replace('_POS', '+').replace('_NEG', '-');
}

export default function AdminPatientsPage() {
  const [searchTerm, setSearchTerm] = useState('');
  const [facilityId, setFacilityId] = useState('');
  const [portalFilter, setPortalFilter] = useState<'ALL' | 'LINKED' | 'UNLINKED'>('ALL');
  const [page, setPage] = useState(1);

  const trimmedSearch = searchTerm.trim();

  const { data: patientsData, isLoading, isError } = usePatients({
    facilityId: facilityId || undefined,
    search: trimmedSearch || undefined,
    page,
    limit: PAGE_LIMIT,
  });

  const { data: facilitiesData } = useFacilitiesQuery({ limit: 100 });
  const { data: patientUsersData } = useUsersQuery({ role: 'PATIENT', limit: 50 });

  const { patients, metaTotal } = useMemo(() => {
    const raw: unknown = patientsData;
    if (Array.isArray(raw)) {
      return { patients: raw as Patient[], metaTotal: null as number | null };
    }
    const obj = raw as { data?: Patient[]; patients?: Patient[]; meta?: { total?: number } } | null;
    const list = Array.isArray(obj?.data)
      ? obj.data
      : Array.isArray(obj?.patients)
        ? obj.patients
        : [];
    const total = typeof obj?.meta?.total === 'number' ? obj.meta.total : null;
    return { patients: list, metaTotal: total };
  }, [patientsData]);

  const facilities = useMemo<Facility[]>(() => {
    const raw: unknown = facilitiesData;
    if (Array.isArray(raw)) return raw as Facility[];
    const obj = raw as { data?: Facility[] } | null;
    return Array.isArray(obj?.data) ? obj.data : [];
  }, [facilitiesData]);

  const userById = useMemo(() => {
    const raw: unknown = patientUsersData;
    const users: User[] = Array.isArray(raw)
      ? (raw as User[])
      : ((raw as { users?: User[]; data?: User[] } | null)?.users ??
          (raw as { data?: User[] } | null)?.data ??
          []);
    const map = new Map<string, User>();
    for (const u of users) {
      if (u.userId) map.set(u.userId, u);
    }
    return map;
  }, [patientUsersData]);

  const filteredPatients = useMemo(() => {
    if (portalFilter === 'ALL') return patients;
    if (portalFilter === 'LINKED') return patients.filter((p) => Boolean(p.userId));
    return patients.filter((p) => !p.userId);
  }, [patients, portalFilter]);

  const linkedCount = useMemo(
    () => patients.filter((p) => Boolean(p.userId)).length,
    [patients]
  );

  const hasNextPage = metaTotal !== null ? page * PAGE_LIMIT < metaTotal : patients.length === PAGE_LIMIT;

  return (
    <div className="flex flex-col gap-gutter-lg">
      <Card variant="outlined" className="p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div>
            <h2 className="font-headline text-headline-md text-on-surface">Patient Directory</h2>
            <p className="font-body text-body-md text-on-surface-variant">
              All clinical patient records, including CHW-registered and walk-in patients without web login accounts.{' '}
              <Link href="/admin/users" className="text-primary underline">
                Manage login accounts
              </Link>
              .
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <Badge variant="outline">
              {metaTotal !== null ? `${metaTotal} total` : `${patients.length} loaded`}
            </Badge>
            <Badge variant="success">
              {linkedCount} portal linked
            </Badge>
            <Badge variant="outline">
              {patients.length - linkedCount} no login
            </Badge>
            <span className="font-mono text-mono-sm text-on-surface-variant">GET /api/v1/patients</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Search Name / Village / Phone</span>
            <input
              id="patient-search"
              type="text"
              placeholder="Search patient..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            />
          </label>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Registered Facility</span>
            <select
              id="patient-facility-filter"
              value={facilityId}
              onChange={(e) => {
                setFacilityId(e.target.value);
                setPage(1);
              }}
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="">All Facilities</option>
              {facilities.map((facility) => (
                <option key={facility.facilityId} value={facility.facilityId}>
                  {facility.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Portal Account</span>
            <select
              id="patient-portal-filter"
              value={portalFilter}
              onChange={(e) => setPortalFilter(e.target.value as 'ALL' | 'LINKED' | 'UNLINKED')}
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="ALL">All Patients</option>
              <option value="LINKED">Portal Linked</option>
              <option value="UNLINKED">No Web Login</option>
            </select>
          </label>
        </div>
      </Card>

      {isLoading && (
        <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
          Loading clinical patient directory…
        </Card>
      )}

      {isError && (
        <Card variant="outlined" className="p-gutter-lg text-center text-danger">
          Failed to load patients from /api/v1/patients.
        </Card>
      )}

      {!isLoading && !isError && filteredPatients.length > 0 && (
        <div className="flex flex-col gap-gutter-card">
          {filteredPatients.map((patient) => {
            const age = computeAgeYears(patient.dateOfBirth);
            const blood = formatBloodGroup(patient.bloodGroup);
            const activeCard =
              patient.cards?.find((c) => c.cardStatus === 'ACTIVE') ?? patient.cards?.[0] ?? null;
            const linkedUser = patient.userId ? userById.get(patient.userId) : undefined;

            return (
              <Card
                key={patient.patientId}
                variant="outlined"
                className="p-gutter-lg flex flex-wrap items-start justify-between gap-gutter-md"
              >
                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <h3 className="font-title text-title-md text-on-surface">{patient.fullName}</h3>
                    <Badge variant="outline">
                      {age !== null ? `${age} yrs` : 'Age N/A'} · {patient.sex}
                    </Badge>
                    {blood && <Badge variant="primary">{blood}</Badge>}
                    {patient.userId ? (
                      <Badge variant="success">Portal Linked</Badge>
                    ) : (
                      <Badge variant="outline">No Web Login</Badge>
                    )}
                  </div>

                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    {patient.phoneE164} · {[patient.villageName, patient.upazila].filter((v) => v && v.trim() !== '' && v.trim() !== '—' && v.trim() !== '-').join(', ') || '—'} · {patient.facilityName ?? '—'}
                  </span>

                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    ID: {patient.patientId.slice(0, 8)} · SMS: {patient.smsConsent ? `ON (${patient.smsLanguage})` : 'OFF'}
                    {activeCard ? ` · Card: ${activeCard.qrSerialCode} (${activeCard.cardStatus})` : ' · No card issued'}
                  </span>

                  {linkedUser && (
                    <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                      Login: @{linkedUser.username} ({linkedUser.phoneE164 ?? '—'})
                    </span>
                  )}
                </div>

                <div className="flex flex-col items-end gap-gutter-xs">
                  <span className="font-mono text-mono-sm text-on-surface-variant">
                    Updated {new Date(patient.updatedAt).toLocaleString()}
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {!isLoading && !isError && filteredPatients.length === 0 && (
        <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
          No patients found matching your criteria.
        </Card>
      )}

      {!isLoading && !isError && (page > 1 || hasNextPage) && (
        <div className="flex items-center justify-between gap-gutter-md">
          <span className="font-mono text-mono-sm text-on-surface-variant">
            Page {page}
            {portalFilter !== 'ALL' && metaTotal !== null && metaTotal > patients.length
              ? ' (portal filter applies to loaded page)'
              : ''}
          </span>
          <div className="flex items-center gap-gutter-sm">
            <Button
              type="button"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!hasNextPage}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}