'use client';

import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useDevicesQuery, useEnrollDevice, useRevokeDevice, useFacilitiesQuery } from '@/hooks/admin.hooks';
import { cn } from '@/lib/utils';
import type { Device } from '@/types';

export default function AdminDevicesPage() {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'REVOKED' | 'SUSPENDED'>('ALL');
  const { data: devicesData } = useDevicesQuery({ status: statusFilter === 'ALL' ? undefined : statusFilter });
  const enrollMutation = useEnrollDevice();
  const revokeMutation = useRevokeDevice();
  const { data: facilitiesData } = useFacilitiesQuery({ limit: 200 });
  const facilities = facilitiesData ?? [];
  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [enrollFieldErrors, setEnrollFieldErrors] = useState<Record<string, string>>({});
  const [publicKeyPem, setPublicKeyPem] = useState('');
  const [revokingDeviceId, setRevokingDeviceId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [enrollFeedbackOpen, setEnrollFeedbackOpen] = useState(false);
  const [rulesetFeedbackOpen, setRulesetFeedbackOpen] = useState(false);

  const generateTestPem = async () => {
    try {
      const keyPair = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify'],
      );
      const exported = await crypto.subtle.exportKey('spki', keyPair.publicKey);
      const binary = String.fromCharCode(...new Uint8Array(exported));
      const base64 = btoa(binary);
      const pem = `-----BEGIN PUBLIC KEY-----\n${base64.match(/.{1,64}/g)!.join('\n')}\n-----END PUBLIC KEY-----`;
      setPublicKeyPem(pem);
    } catch {
      setEnrollError('Failed to generate test P-256 key pair');
    }
  };

  const handleEnrollSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setEnrollError(null);
    setEnrollFieldErrors({});
    const formData = new FormData(e.currentTarget);
    try {
      await enrollMutation.mutateAsync({
        hardwareSerial: formData.get('hardwareSerial') as string,
        facilityId: formData.get('facilityId') as string,
        firmwareVersion: formData.get('firmwareVersion') as string,
        publicKeyPem: formData.get('publicKeyPem') as string,
      });
      setEnrollError(null);
      (e.target as HTMLFormElement).reset();
      setEnrollFeedbackOpen(true);
      setTimeout(() => setEnrollFeedbackOpen(false), 4000);
    } catch (err) {
      const e = err as { message?: string; details?: unknown };
      const baseMsg = e?.message ?? 'Failed to enroll device';
      const rawDetails = e?.details;
      if (Array.isArray(rawDetails) && rawDetails.length > 0) {
        const isIssueObjects = rawDetails.every(
          (d): d is { path?: string; message?: string } =>
            typeof d === 'object' && d !== null && ('path' in d || 'message' in d)
        );
        if (isIssueObjects) {
          const issues = rawDetails as Array<{ path?: string; message?: string }>;
          const entries = Object.fromEntries(
            issues.map((d) => [String(d.path ?? 'field'), String(d.message ?? '')])
          ) as Record<string, string>;
          setEnrollFieldErrors(entries);
          setEnrollError(`Validation failed: ${issues.map((d) => `${d.path ?? 'field'}: ${d.message ?? ''}`).join('; ')}`);
        } else {
          const fields = rawDetails.filter((d): d is string => typeof d === 'string' && d.trim().length > 0);
          setEnrollFieldErrors({});
          setEnrollError(fields.length > 0 ? `${baseMsg} (${fields.join(', ')})` : baseMsg);
        }
      } else {
        setEnrollFieldErrors({});
        setEnrollError(baseMsg);
      }
    }
  };

  const handleRevoke = async (deviceId: string) => {
    setRevokingDeviceId(deviceId);
    setRevokeReason('');
  };

  const handleRevokeConfirm = async () => {
    if (!revokeReason || revokeReason.length < 3) return;
    try {
      await revokeMutation.mutateAsync({ id: revokingDeviceId!, reason: revokeReason });
      setRevokingDeviceId(null);
      setRevokeReason('');
    } catch (err) {
      const e = err as { message?: string };
      setEnrollError(e?.message ?? 'Failed to revoke device');
    }
  };

  const filteredDevices = devicesData?.filter((device: Device) => {
    const matchStatus = statusFilter === 'ALL' || device.status === statusFilter;
    return matchStatus;
  }) || [];

  const facilityName = (id: string | null): string =>
    facilities.find((f) => f.facilityId === id)?.name ?? id ?? '—';

  return (
    <div className="flex flex-col gap-gutter-lg">
      <main className="flex-1 max-w-7xl w-full mx-auto px-page-margin py-gutter-xl grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Left: Device Registry */}
        <section aria-labelledby="devices-heading" className="lg:col-span-7 flex flex-col gap-gutter-card">
          <Card variant="outlined" className="p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md">
            <h2 id="devices-heading" className="font-headline text-headline-md text-on-surface">Enrolled Edge Hardware</h2>
            <select
              id="device-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'REVOKED' | 'SUSPENDED')}
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="SUSPENDED">SUSPENDED</option>
              <option value="REVOKED">REVOKED</option>
            </select>
          </Card>

          {filteredDevices.map((device: Device) => (
            <Card
              key={device.deviceId}
              variant="outlined"
              className={cn('p-gutter-lg flex flex-col gap-gutter-md', device.status === 'REVOKED' && 'border-danger')}
            >
              <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span className="font-mono text-mono-lg text-on-surface">{device.hardwareSerial}</span>
                  <Badge variant={device.status === 'ACTIVE' ? 'success' : device.status === 'SUSPENDED' ? 'warning' : 'error'}>
                    {device.status}
                  </Badge>
                </div>
                {device.status === 'ACTIVE' && (
                  <Button variant="danger" size="sm" onClick={() => void handleRevoke(device.deviceId)} disabled={revokeMutation.isPending}>
                    Revoke Key
                  </Button>
                )}
                {device.status === 'REVOKED' && (
                  <span className="font-mono text-mono-sm text-on-danger-container tabular-nums">Revoked {device.revokedAt}</span>
                )}
              </header>
              <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {facilityName(device.assignedFacilityId)} · CHW: {device.assignedChwId || '—'} · FW {device.firmwareVersion} · JWK: {device.jwkThumbprint?.slice(0, 4)}…{device.jwkThumbprint?.slice(-4)} · Enrolled {device.enrolledAt}
              </p>
              {device.status === 'REVOKED' && device.revocationReason && (
                <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  Reason: {device.revocationReason} · JWK in revoked_kids
                </p>
              )}
            </Card>
          ))}

          {filteredDevices.length === 0 && (
            <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
              No devices found matching your criteria.
            </Card>
          )}
          {revokingDeviceId && (
            <Card variant="outlined" className="p-gutter-lg border border-danger bg-danger-container/5 flex flex-col gap-gutter-md">
              <h3 className="font-title text-title-md text-on-surface">Revoke Device Key</h3>
              <p className="font-body text-body-sm text-on-surface-variant">
                Enter a revocation reason (3+ characters) for {revokingDeviceId}:
              </p>
              <input
                type="text"
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="Reason for revocation…"
                className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-sm"
              />
              <div className="flex items-center gap-gutter-sm">
                <Button variant="secondary" size="sm" onClick={() => { setRevokingDeviceId(null); setRevokeReason(''); }}>
                  Cancel
                </Button>
                <Button variant="danger" size="sm" onClick={handleRevokeConfirm} disabled={revokeMutation.isPending || revokeReason.length < 3}>
                  Confirm Revoke
                </Button>
              </div>
            </Card>
          )}
        </section>

        {/* Right: Enroll New Device */}
        <section aria-labelledby="enroll-heading" className="lg:col-span-5 bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <h2 id="enroll-heading" className="font-headline text-headline-md text-on-surface">Enroll New Device</h2>
            <span className="font-mono text-mono-sm text-on-surface-variant">POST /devices</span>
          </header>

          <form id="enroll-form" onSubmit={(e) => void handleEnrollSubmit(e)} className="flex flex-col gap-gutter-md">
            {enrollError && (
              <div className="bg-danger-container border border-danger rounded p-gutter-md font-label text-label-lg text-on-danger-container" role="alert">
                {enrollError}
                {Object.keys(enrollFieldErrors).length > 0 && (
                  <ul className="list-disc pl-4 mt-gutter-sm space-y-gutter-xs text-on-danger-container">
                    {Object.entries(enrollFieldErrors).map(([field, message]) => (
                      <li key={field} className="font-label text-label-md text-on-danger-container">
                        {field}: {message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface-variant">Hardware Serial</span>
              <input
                name="hardwareSerial"
                type="text"
                placeholder="ESP32-RVT-XXXX"
                required
                className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-mono text-mono-sm"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface-variant">Assigned Facility</span>
              <select
                name="facilityId"
                required
                className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md"
              >
                <option value="">Select facility…</option>
                {facilities.map((facility) => (
                  <option key={facility.facilityId} value={facility.facilityId}>
                    {facility.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface-variant">Firmware Version</span>
              <input
                name="firmwareVersion"
                type="text"
                defaultValue="v2.4.1"
                required
                className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-mono text-mono-sm"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-on-surface-variant">ECDSA P-256 Public Key (SPKI PEM)</span>
              <div className="flex flex-col gap-gutter-sm">
                <textarea
                  name="publicKeyPem"
                  rows={4}
                  value={publicKeyPem}
                  onChange={(e) => setPublicKeyPem(e.target.value)}
                  placeholder="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
                  required
                  className="p-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-mono text-mono-sm"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void generateTestPem()}
                  disabled={enrollMutation.isPending}
                >
                  Generate Test P-256 PEM
                </Button>
              </div>
            </label>

            {enrollFeedbackOpen && (
              <div className="bg-primary-container border border-primary rounded p-gutter-md items-center gap-gutter-sm">
                <span className="material-symbols-outlined text-title-md text-on-primary-container" aria-hidden="true">verified_user</span>
                <span className="font-label text-label-lg text-on-primary-container">Device enrolled and JWK published to /.well-known/jwks.json.</span>
              </div>
            )}

            <Button type="submit" variant="primary" size="xl" loading={enrollMutation.isPending} className="w-full">
              Enroll Device Key
            </Button>
          </form>
        </section>
      </main>
    </div>
  );
}