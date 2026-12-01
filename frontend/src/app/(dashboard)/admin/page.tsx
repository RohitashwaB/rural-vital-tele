'use client';

import { DashboardHeader } from '@/components/layouts/dashboard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Wifi, Database, AlertTriangle, Server, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';

const metrics = [
  { label: 'Sync Status', value: 'Active', icon: RefreshCw, status: 'healthy' },
  { label: 'Last Sync', value: '2 min ago', icon: Database, status: 'healthy' },
  { label: 'Pending Mutations', value: '3', icon: AlertTriangle, status: 'warning' },
  { label: 'Failed Mutations', value: '0', icon: AlertTriangle, status: 'healthy' },
  { label: 'JWKS Freshness', value: 'Fresh', icon: Wifi, status: 'healthy' },
  { label: 'Formulary Freshness', value: 'Fresh', icon: Database, status: 'healthy' },
];

const gatewayRejections = [
  { timestamp: '2026-12-01 10:23:45', endpoint: '/patients/verify-card', reason: 'INVALID_SIGNATURE', facility: 'Rural UHC-1', patientUid: 'RV-2026-001' },
  { timestamp: '2026-12-01 09:15:22', endpoint: '/patients/verify-card', reason: 'REVOKED_KEY', facility: 'UZHC-3', patientUid: 'RV-2026-045' },
  { timestamp: '2026-12-01 08:42:10', endpoint: '/referrals', reason: 'EXPIRED_TIMESTAMP', facility: 'DH-2', patientUid: 'RV-2026-012' },
  { timestamp: '2026-12-01 07:30:05', endpoint: '/patients/verify-card', reason: 'MALFORMED_CBOR', facility: 'MCWC-1', patientUid: 'RV-2026-078' },
  { timestamp: '2026-12-01 06:18:33', endpoint: '/prescriptions', reason: 'RATE_LIMIT', facility: 'CC-4', patientUid: 'RV-2026-033' },
];

const reasonColors = {
  INVALID_SIGNATURE: 'news2-red',
  REVOKED_KEY: 'news2-red',
  EXPIRED_TIMESTAMP: 'news2-yellow',
  MALFORMED_CBOR: 'news2-yellow',
  RATE_LIMIT: 'news2-yellow',
} as const;

export default function AdminDashboardPage() {
  return (
    <div className="space-y-6">
      <DashboardHeader
        title="System Health"
        subtitle="Sync telemetry, gateway rejection metrics & JWKS freshness"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {metrics.map((metric, index) => (
          <Card key={index} className="bg-slate-800/50 border-slate-700">
            <CardContent className="p-6">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm text-slate-400">{metric.label}</p>
                  <p className="text-2xl font-bold text-white mt-1">{metric.value}</p>
                </div>
                <div className={cn(
                  'w-12 h-12 rounded-lg flex items-center justify-center',
                  metric.status === 'healthy' ? 'bg-news2-green/20' : 'bg-news2-yellow/20'
                )}>
                  <metric.icon className={cn('h-6 w-6', metric.status === 'healthy' ? 'text-news2-green' : 'text-news2-yellow')} />
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="bg-slate-800/50 border-slate-700">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Server className="h-5 w-5 text-deep-teal" />
              Gateway Rejection Metrics (Last 24h)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-700 text-left text-slate-400">
                    <th className="pb-3 font-medium">Time</th>
                    <th className="pb-3 font-medium">Endpoint</th>
                    <th className="pb-3 font-medium">Reason</th>
                    <th className="pb-3 font-medium">Facility</th>
                    <th className="pb-3 font-medium">Patient UID</th>
                  </tr>
                </thead>
                <tbody>
                  {gatewayRejections.map((rejection, index) => (
                    <tr key={index} className="border-b border-slate-700/50 hover:bg-slate-800/50">
                      <td className="py-3 font-mono text-slate-300">{rejection.timestamp}</td>
                      <td className="py-3 text-white">{rejection.endpoint}</td>
                      <td className="py-3">
                        <Badge variant={reasonColors[rejection.reason as keyof typeof reasonColors] as any}>
                          {rejection.reason}
                        </Badge>
                      </td>
                      <td className="py-3 text-slate-300">{rejection.facility}</td>
                      <td className="py-3 font-mono text-slate-400">{rejection.patientUid}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-800/50 border-slate-700">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wifi className="h-5 w-5 text-deep-teal" />
              JWKS & Formulary Cache Status
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="bg-slate-900/50 border border-slate-700 rounded-lg p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Wifi className="h-5 w-5 text-news2-green" />
                  <span className="font-medium text-white">JWKS Cache</span>
                </div>
                <Badge variant="news2-green">Fresh</Badge>
              </div>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-slate-400">Keys Cached</p>
                  <p className="text-white font-mono">12</p>
                </div>
                <div>
                  <p className="text-slate-400">Revoked Keys</p>
                  <p className="text-white font-mono">2</p>
                </div>
                <div>
                  <p className="text-slate-400">Last Fetched</p>
                  <p className="text-white font-mono">2h 15m ago</p>
                </div>
                <div>
                  <p className="text-slate-400">Expires In</p>
                  <p className="text-white font-mono">4d 21h</p>
                </div>
              </div>
            </div>

            <div className="bg-slate-900/50 border border-slate-700 rounded-lg p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Database className="h-5 w-5 text-news2-green" />
                  <span className="font-medium text-white">Formulary Cache</span>
                </div>
                <Badge variant="news2-green">Fresh</Badge>
              </div>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-slate-400">Drugs Cached</p>
                  <p className="text-white font-mono">247</p>
                </div>
                <div>
                  <p className="text-slate-400">Categories</p>
                  <p className="text-white font-mono">12</p>
                </div>
                <div>
                  <p className="text-slate-400">Last Fetched</p>
                  <p className="text-white font-mono">1d 3h ago</p>
                </div>
                <div>
                  <p className="text-slate-400">Expires In</p>
                  <p className="text-white font-mono">28d 21h</p>
                </div>
              </div>
            </div>

            <Button variant="outline" className="w-full" disabled>
              <RefreshCw className="h-4 w-4 mr-2" />
              Force Cache Refresh
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}