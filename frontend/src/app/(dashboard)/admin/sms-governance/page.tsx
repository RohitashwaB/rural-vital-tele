'use client';

import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useSmsTemplatesQuery, useSmsLogsQuery } from '@/hooks/admin.hooks';
import { cn } from '@/lib/utils';
import type { SmsTemplate, SmsLog } from '@/types';

type SmsStatusFilter = 'ALL' | 'QUEUED' | 'SENT_TO_GATEWAY' | 'DELIVERED' | 'FAILED' | 'BLOCKED_NO_CONSENT';

export default function AdminSmsGovernancePage() {
  const [statusFilter, setStatusFilter] = useState<SmsStatusFilter>('ALL');
  const { data: templatesData } = useSmsTemplatesQuery();
  const { data: logsData } = useSmsLogsQuery({ status: statusFilter === 'ALL' ? undefined : statusFilter });

  const templates = templatesData || [];
  const logs = (logsData)?.data || [];

  return (
    <div className="flex flex-col gap-gutter-xl">
      {/* Approved Zero-PHI Templates */}
      <section aria-labelledby="templates-heading" className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between gap-gutter-md">
          <h2 id="templates-heading" className="font-headline text-headline-md text-on-surface">Approved Zero-PHI Templates</h2>
          <span className="font-mono text-mono-sm text-on-surface-variant">GET /api/v1/sms/templates</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-card items-stretch">
          {templates.map((template: SmsTemplate) => (
            <Card key={template.templateId} variant="outlined" className="p-gutter-lg flex flex-col justify-between gap-gutter-sm">
              <div className="flex items-center justify-between">
                <span className="font-title text-title-md text-on-surface">{template.templateCode}</span>
                <span className="font-mono text-mono-sm text-primary">
                  {template.encodingType} · {template.charCount}
                </span>
              </div>
              <p className="font-body text-body-md text-on-surface-variant">
                {template.bodyTemplate}
              </p>
            </Card>
          ))}
        </div>
      </section>

      {/* SMS Dispatch Audit Logs */}
      <section aria-labelledby="sms-logs-heading" className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <header className="flex flex-wrap items-center justify-between gap-gutter-md">
          <h2 id="sms-logs-heading" className="font-headline text-headline-md text-on-surface">SMS Dispatch Audit Logs</h2>
          <select
            id="sms-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as SmsStatusFilter)}
            className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md"
          >
            <option value="ALL">All Statuses</option>
            <option value="DELIVERED">DELIVERED</option>
            <option value="BLOCKED_NO_CONSENT">BLOCKED_NO_CONSENT</option>
            <option value="QUEUED">QUEUED</option>
            <option value="SENT_TO_GATEWAY">SENT_TO_GATEWAY</option>
            <option value="FAILED">FAILED</option>
          </select>
        </header>

        <div className="flex flex-col gap-gutter-sm">
          {logs.map((log: SmsLog) => (
            <Card
              key={log.smsLogId}
              variant={log.deliveryStatus === 'BLOCKED_NO_CONSENT' ? 'filled' : 'outlined'}
              className={cn('p-gutter-md flex flex-wrap items-center justify-between gap-gutter-md', log.deliveryStatus === 'BLOCKED_NO_CONSENT' && 'bg-danger-container border-danger')}
            >
              <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                {log.templateCode} · {log.opaqueRefCode} · {log.maskedPhonePreview} · {log.segmentCount} seg · {log.gatewayProvider}
              </span>
              <Badge
                variant={
                  log.deliveryStatus === 'DELIVERED' ? 'success' :
                  log.deliveryStatus === 'BLOCKED_NO_CONSENT' ? 'error' :
                  log.deliveryStatus === 'QUEUED' ? 'warning' :
                  log.deliveryStatus === 'SENT_TO_GATEWAY' ? 'primary' :
                  log.deliveryStatus === 'FAILED' ? 'error' :
                  'outline'
                }
              >
                {log.deliveryStatus}
              </Badge>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}