'use client';

import { DashboardHeader } from '@/components/layouts/dashboard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { Filter, Download, Search } from 'lucide-react';
import { Input } from '@/components/ui/field';
import { cn } from '@/lib/utils';

const mockAuditLogs = [
  { id: '1', userId: '1', userRole: 'ADMIN', action: 'CREATE_USER', resourceType: 'USER', resourceId: '5', details: { email: 'new.doctor@clinic.gov.bd', role: 'DOCTOR' }, ipAddress: '192.168.1.100', userAgent: 'Mozilla/5.0...', timestamp: '2026-12-01 10:15:22' },
  { id: '2', userId: '2', userRole: 'DOCTOR', action: 'RESOLVE_REFERRAL', resourceType: 'REFERRAL', resourceId: 'REF-2026-045', details: { status: 'ACCEPTED', toFacility: 'DH-2' }, ipAddress: '192.168.1.105', userAgent: 'Mozilla/5.0...', timestamp: '2026-12-01 10:10:45' },
  { id: '3', userId: '1', userRole: 'ADMIN', action: 'ENROLL_DEVICE', resourceType: 'DEVICE', resourceId: 'esp32-kit-006', details: { facilityId: '4', name: 'New Kit' }, ipAddress: '192.168.1.100', userAgent: 'Mozilla/5.0...', timestamp: '2026-12-01 09:30:12' },
  { id: '4', userId: '3', userRole: 'DOCTOR', action: 'CREATE_PRESCRIPTION', resourceType: 'PRESCRIPTION', resourceId: 'RX-2026-078', details: { patientId: 'RV-2026-012', drugs: 3 }, ipAddress: '192.168.1.110', userAgent: 'Mozilla/5.0...', timestamp: '2026-12-01 09:15:33' },
  { id: '5', userId: '1', userRole: 'ADMIN', action: 'PUBLISH_RULESET', resourceType: 'RULESET', resourceId: 'v3', details: { version: 3, changes: 'Updated SpO2 thresholds' }, ipAddress: '192.168.1.100', userAgent: 'Mozilla/5.0...', timestamp: '2026-11-20 14:20:00' },
  { id: '6', userId: '2', userRole: 'DOCTOR', action: 'VIEW_PATIENT', resourceType: 'PATIENT', resourceId: 'RV-2026-045', details: { accessedFields: ['vitals', 'prescriptions'] }, ipAddress: '192.168.1.105', userAgent: 'Mozilla/5.0...', timestamp: '2026-12-01 08:45:22' },
  { id: '7', userId: '1', userRole: 'ADMIN', action: 'REVOKE_DEVICE', resourceType: 'DEVICE', resourceId: 'esp32-kit-004', details: { reason: 'Device lost in flood' }, ipAddress: '192.168.1.100', userAgent: 'Mozilla/5.0...', timestamp: '2026-11-20 11:30:00' },
  { id: '8', userId: '4', userRole: 'CAREGIVER', action: 'SCAN_CARD', resourceType: 'PATIENT', resourceId: 'RV-2026-078', details: { method: 'NFC', verified: true }, ipAddress: '192.168.1.120', userAgent: 'Mozilla/5.0...', timestamp: '2026-12-01 07:20:15' },
];

const actionColors = {
  CREATE_USER: 'news2-green',
  RESOLVE_REFERRAL: 'news2-blue',
  ENROLL_DEVICE: 'news2-green',
  CREATE_PRESCRIPTION: 'news2-blue',
  PUBLISH_RULESET: 'news2-red',
  VIEW_PATIENT: 'news2-yellow',
  REVOKE_DEVICE: 'news2-red',
  SCAN_CARD: 'news2-green',
} as const;

export default function AdminAuditPage() {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'ADMIN' | 'DOCTOR' | 'CAREGIVER'>('ALL');

  const filteredLogs = mockAuditLogs.filter((log) => {
    const matchesSearch = log.action.toLowerCase().includes(search.toLowerCase()) ||
      log.resourceType.toLowerCase().includes(search.toLowerCase()) ||
      log.resourceId.toLowerCase().includes(search.toLowerCase());
    const matchesRole = roleFilter === 'ALL' || log.userRole === roleFilter;
    return matchesSearch && matchesRole;
  });

  return (
    <div className="space-y-6">
      <DashboardHeader
        title="Audit Ledger"
        subtitle="Immutable Clinical Confidentiality & RLS Access Audit Trail"
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline">
              <Download className="h-4 w-4 mr-2" />
              Export CSV
            </Button>
          </div>
        }
      />

      <Card className="bg-slate-800/50 border-slate-700">
        <CardContent className="p-6">
          <div className="flex flex-col sm:flex-row gap-4 mb-6">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
              <Input
                placeholder="Search audit logs..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>
            <Select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as any)}
              options={[
                { value: 'ALL', label: 'All Roles' },
                { value: 'ADMIN', label: 'Admin' },
                { value: 'DOCTOR', label: 'Doctor' },
                { value: 'CAREGIVER', label: 'Caregiver' },
              ]}
              className="w-48"
            />
          </div>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Timestamp</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Resource</TableHead>
                  <TableHead>Details</TableHead>
                  <TableHead>IP Address</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredLogs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-mono text-slate-300">{log.timestamp}</TableCell>
                    <TableCell className="text-white">User #{log.userId}</TableCell>
                    <TableCell>
                      <Badge variant={log.userRole === 'ADMIN' ? 'news2-red' : log.userRole === 'DOCTOR' ? 'news2-blue' : 'news2-yellow'}>
                        {log.userRole}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={actionColors[log.action as keyof typeof actionColors] as any}>
                        {log.action.replace(/_/g, ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div>
                        <p className="font-mono text-white">{log.resourceType}</p>
                        <p className="text-sm text-slate-400 font-mono">{log.resourceId}</p>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-xs">
                      <pre className="text-xs text-slate-300 font-mono whitespace-pre-wrap truncate">{JSON.stringify(log.details, null, 2)}</pre>
                    </TableCell>
                    <TableCell className="font-mono text-slate-400">{log.ipAddress}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-slate-800/50 border-slate-700">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-deep-teal" />
            Audit Integrity
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4 text-center">
            <p className="text-3xl font-bold text-news2-green">✓</p>
            <p className="text-sm text-slate-400 mt-1">Append-only ledger</p>
          </div>
          <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4 text-center">
            <p className="text-3xl font-bold text-news2-green">SHA-256</p>
            <p className="text-sm text-slate-400 mt-1">Cryptographic chaining</p>
          </div>
          <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4 text-center">
            <p className="text-3xl font-bold text-news2-green">RLS</p>
            <p className="text-sm text-slate-400 mt-1">Row-level security enforced</p>
          </div>
          <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4 text-center">
            <p className="text-3xl font-bold text-news2-green">7 Years</p>
            <p className="text-sm text-slate-400 mt-1">Retention period</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

import { useState } from 'react';
import { Select } from '@/components/ui/field';
import { Shield } from 'lucide-react';