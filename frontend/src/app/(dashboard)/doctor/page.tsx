'use client';

import { useState, useEffect, Suspense } from 'react';
import { DashboardHeader } from '@/components/layouts/dashboard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RedAlertToastBanner } from '@/components/clinical/RedAlertToastBanner';
import { News2TierBadge, News2TierBadgeFromScore } from '@/components/clinical/News2TierBadge';
import { useRedAlertSocket } from '@/hooks/useRedAlertSocket';
import { useReferralQueue, useResolveReferral } from '@/hooks/referral.hooks';
import { Plus, Search, Eye, AlertTriangle, Stethoscope, Wifi, WifiOff, CheckCircle, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Select } from '@/components/ui/field';
import type { ReferralSummary } from '@/types';
import dynamic from 'next/dynamic';

const CardScannerModal = dynamic(
  () => import('@/components/clinical/CardScannerModal').then((mod) => mod.CardScannerModal),
  { ssr: false, loading: () => <div className="flex items-center justify-center p-8"><Loader2 className="h-8 w-8 animate-spin text-deep-teal" /></div> }
);

const mockReferrals: ReferralSummary[] = [
  { id: 'REF-2026-045', patientUid: 'RV-2026-012', patientName: 'Ahmed Ali', fromFacility: 'Rural UHC-1', toFacility: 'Dhaka Medical College', news2Tier: 'RED', news2Score: 7, status: 'PENDING', createdAt: '2026-12-01T10:15:00Z', chiefComplaint: 'Severe dyspnea, SpO2 85%, altered mental status' },
  { id: 'REF-2026-044', patientUid: 'RV-2026-034', patientName: 'Fatima Begum', fromFacility: 'UZHC-3', toFacility: 'Chittagong Medical College', news2Tier: 'RED', news2Score: 6, status: 'PENDING', createdAt: '2026-12-01T09:45:00Z', chiefComplaint: 'Chest pain, HR 135, BP 90/60, diaphoresis' },
  { id: 'REF-2026-043', patientUid: 'RV-2026-056', patientName: 'Rahim Uddin', fromFacility: 'MCWC-1', toFacility: 'Dhaka Shishu Hospital', news2Tier: 'YELLOW', news2Score: 3, status: 'PENDING', createdAt: '2026-12-01T08:30:00Z', chiefComplaint: 'Fever 39.2°C, RR 24, mild dehydration' },
  { id: 'REF-2026-042', patientUid: 'RV-2026-078', patientName: 'Karim Hasan', fromFacility: 'Rural UHC-1', toFacility: undefined, news2Tier: 'YELLOW', news2Score: 2, status: 'PENDING', createdAt: '2026-12-01T07:15:00Z', chiefComplaint: 'Persistent cough, SpO2 93%, HR 105' },
  { id: 'REF-2026-041', patientUid: 'RV-2026-023', patientName: 'Ayesha Khatun', fromFacility: 'UHC-2', toFacility: undefined, news2Tier: 'GREEN', news2Score: 0, status: 'PENDING', createdAt: '2026-12-01T06:00:00Z', chiefComplaint: 'Routine antenatal checkup' },
];

export default function DoctorDashboardPage() {
  const [scannerOpen, setScannerOpen] = useState(false);
  const [selectedReferral, setSelectedReferral] = useState<ReferralSummary | null>(null);
  const [redAlert, setRedAlert] = useState<ReferralSummary | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'ACCEPTED' | 'REJECTED'>('ALL');
  const resolveMutation = useResolveReferral();

  const facilityId = 'FAC-001';
  const { isConnected } = useRedAlertSocket({
    facilityId,
    onRedAlert: (referral) => {
      setRedAlert(referral);
    },
    enabled: true,
  });

  const { data: queueData } = useReferralQueue({ facilityId, status: statusFilter === 'ALL' ? undefined : statusFilter });

  const referrals = queueData?.referrals || mockReferrals;

  const sortedReferrals = [...referrals].sort((a, b) => {
    const tierOrder = { RED: 0, YELLOW: 1, GREEN: 2 };
    return tierOrder[a.news2Tier] - tierOrder[b.news2Tier];
  });

  const filteredReferrals = sortedReferrals.filter((r) =>
    r.patientName.toLowerCase().includes(search.toLowerCase()) ||
    r.patientUid.toLowerCase().includes(search.toLowerCase()) ||
    r.fromFacility.toLowerCase().includes(search.toLowerCase())
  );

  const handleAccept = (referral: ReferralSummary) => {
    resolveMutation.mutate({ id: referral.id, data: { status: 'ACCEPTED' } });
  };

  const handleReject = (referral: ReferralSummary) => {
    resolveMutation.mutate({ id: referral.id, data: { status: 'REJECTED' } });
  };

  const handleView = (referral: ReferralSummary) => {
    setSelectedReferral(referral);
  };

  return (
    <div className="space-y-6">
      <DashboardHeader
        title="Live NEWS2 Triage Queue"
        subtitle="RED → YELLOW → GREEN priority ordering with real-time alerts"
        actions={
          <div className="flex items-center gap-3">
            <div className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm', isConnected ? 'bg-news2-green/20 text-news2-green' : 'bg-news2-red/20 text-news2-red')}>
              {isConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {isConnected ? 'Live' : 'Offline'}
            </div>
            <Button onClick={() => setScannerOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Walk-in Scan
            </Button>
          </div>
        }
      />

      <div className="flex flex-col sm:flex-row gap-4 mb-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <input
            type="text"
            placeholder="Search queue..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-slate-800 border border-slate-600 rounded-md text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-deep-teal"
          />
        </div>
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
          options={[
            { value: 'ALL', label: 'All Status' },
            { value: 'PENDING', label: 'Pending' },
            { value: 'ACCEPTED', label: 'Accepted' },
            { value: 'REJECTED', label: 'Rejected' },
          ]}
          className="w-48"
        />
      </div>

      <Card className="bg-slate-800/50 border-slate-700">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12">Tier</TableHead>
                  <TableHead>Patient</TableHead>
                  <TableHead>UID</TableHead>
                  <TableHead>From Facility</TableHead>
                  <TableHead>To Facility</TableHead>
                  <TableHead>Score</TableHead>
                  <TableHead>Time</TableHead>
                  <TableHead>Chief Complaint</TableHead>
                  <TableHead className="w-32">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredReferrals.map((referral) => (
                  <TableRow key={referral.id} className={cn(
                    referral.news2Tier === 'RED' && 'bg-news2-red/5',
                    referral.news2Tier === 'YELLOW' && 'bg-news2-yellow/5'
                  )}>
                    <TableCell>
                      <News2TierBadge tier={referral.news2Tier} score={referral.news2Score} size="sm" />
                    </TableCell>
                    <TableCell className="font-medium text-white">{referral.patientName}</TableCell>
                    <TableCell className="font-mono text-slate-300">{referral.patientUid}</TableCell>
                    <TableCell className="text-slate-300">{referral.fromFacility}</TableCell>
                    <TableCell className="text-slate-300">{referral.toFacility || '—'}</TableCell>
                    <TableCell className="font-mono font-bold text-lg">
                      {referral.news2Score}
                    </TableCell>
                    <TableCell className="text-sm text-slate-400">
                      {new Date(referral.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-slate-300">{referral.chiefComplaint}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="icon" onClick={() => handleView(referral)} aria-label="View details">
                          <Eye className="h-4 w-4" />
                        </Button>
                        {referral.status === 'PENDING' && referral.news2Tier === 'RED' && (
                          <Button variant="destructive" size="icon" onClick={() => handleAccept(referral)} className="bg-news2-green hover:bg-news2-green/90" aria-label="Accept referral">
                            <CheckCircle className="h-4 w-4" />
                          </Button>
                        )}
                        {referral.status === 'PENDING' && (
                          <Button variant="ghost" size="icon" className="text-news2-red hover:text-news2-red" onClick={() => handleReject(referral)} aria-label="Reject referral">
                            <AlertTriangle className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {redAlert && (
        <RedAlertToastBanner
          referral={redAlert}
          onDismiss={() => setRedAlert(null)}
          onView={() => handleView(redAlert)}
        />
      )}

      <Dialog open={scannerOpen} onOpenChange={setScannerOpen}>
        <DialogContent className="max-w-md max-h-[90vh]">
          <DialogHeader>
            <DialogTitle>Walk-in Card Verification</DialogTitle>
          </DialogHeader>
          <CardScannerModal
            open={scannerOpen}
            onOpenChange={setScannerOpen}
            onVerify={(result) => {
              if (result.valid && result.payload) {
                // Navigate to patient view
                console.log('Card verified:', result.payload.patient_uid);
              }
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={!!selectedReferral} onOpenChange={() => setSelectedReferral(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Referral Details</DialogTitle>
          </DialogHeader>
          {selectedReferral && (
            <div className="space-y-4 p-4">
              <div className="flex items-center gap-4">
                <News2TierBadge tier={selectedReferral.news2Tier} score={selectedReferral.news2Score} size="lg" />
                <div>
                  <p className="font-medium text-white">{selectedReferral.patientName}</p>
                  <p className="text-sm text-slate-400 font-mono">{selectedReferral.patientUid}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div><p className="text-slate-400">From</p><p className="font-medium">{selectedReferral.fromFacility}</p></div>
                <div><p className="text-slate-400">To</p><p className="font-medium">{selectedReferral.toFacility || 'Not assigned'}</p></div>
                <div><p className="text-slate-400">Status</p><p className="font-medium capitalize">{selectedReferral.status.toLowerCase()}</p></div>
                <div><p className="text-slate-400">Time</p><p className="font-medium">{new Date(selectedReferral.createdAt).toLocaleString()}</p></div>
              </div>
              <div className="border-t border-slate-700 pt-4">
                <p className="text-slate-400 mb-1">Chief Complaint</p>
                <p className="text-white">{selectedReferral.chiefComplaint}</p>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}