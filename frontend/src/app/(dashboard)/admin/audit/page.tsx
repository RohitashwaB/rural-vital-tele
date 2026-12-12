'use client';

import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useAuditLogsQuery } from '@/hooks/admin.hooks';
import type { AuditLog } from '@/types';

export default function AdminAuditPage() {
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'DOCTOR' | 'ADMIN' | 'CAREGIVER'>('ALL');

  const { data: auditData } = useAuditLogsQuery({
    role: roleFilter === 'ALL' ? undefined : roleFilter,
  });

  const logs = auditData?.data || [];

  const filteredLogs = logs.filter((log: AuditLog) => {
    const matchRole = roleFilter === 'ALL' || log.actorRole === roleFilter;
    return matchRole;
  });

  return (
    <div className="flex flex-col gap-gutter-lg">
      <main className="flex-1 max-w-7xl w-full mx-auto px-page-margin py-gutter-xl flex flex-col gap-gutter-lg">
        <section aria-labelledby="audit-heading" className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <h2 id="audit-heading" className="font-headline text-headline-md text-on-surface">Immutable Clinical Audit Ledger</h2>
            <span className="font-mono text-mono-sm text-on-surface-variant">sync_audit.clinical_audit_logs · Zero-PHI Operational Trail</span>
          </div>

          <select
            id="audit-role-filter"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'ALL' | 'DOCTOR' | 'ADMIN' | 'CAREGIVER')}
            className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md"
          >
            <option value="ALL">All Actor Roles</option>
            <option value="DOCTOR">DOCTOR</option>
            <option value="ADMIN">ADMIN</option>
            <option value="CAREGIVER">CAREGIVER</option>
          </select>
        </section>

        <section className="flex flex-col gap-gutter-card">
          {filteredLogs.map((log: AuditLog) => (
            <Card key={log.auditId} variant="outlined" className="p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <span className="font-mono text-mono-md text-on-surface">{log.actionType}</span>
                  <Badge variant={log.actorRole === 'ADMIN' ? 'error' : log.actorRole === 'DOCTOR' ? 'primary' : 'warning'}>
                    {log.actorRole}
                  </Badge>
                </div>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {log.auditId} · Actor: {log.actorUserId} · Target: {log.targetSchema}.{log.targetTable} ({log.targetRecordId}) · {log.metadataJsonb ? (log.metadataJsonb)['method'] as string || '' : ''} {log.metadataJsonb ? (log.metadataJsonb)['path'] as string || '' : ''} → {log.metadataJsonb ? (log.metadataJsonb)['statusCode'] as string || '' : ''}
                </span>
              </div>
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">{new Date(log.occurredAt).toLocaleString()}</span>
            </Card>
          ))}

          {filteredLogs.length === 0 && (
            <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
              No audit logs found matching your criteria.
            </Card>
          )}
        </section>
      </main>
    </div>
  );
}