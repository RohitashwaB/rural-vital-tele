'use client';

import { useState } from 'react';
import { DashboardHeader } from '@/components/layouts/dashboard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input, Select, Textarea } from '@/components/ui/field';
import { News2TierBadge, News2TierBadgeFromScore } from '@/components/clinical/News2TierBadge';
import { VitalsBreakdownGrid } from '@/components/clinical/VitalsBreakdownGrid';
import { SmsDispatchDrawer } from '@/components/clinical/SmsDispatchDrawer';
import { CryptoSignatureBadge } from '@/components/common/CryptoSignatureBadge';
import { AlertTriangle, Pill, Clock, ShieldCheck, FileText, MessageSquare, Send, Loader2, CheckCircle, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SmsDispatchRequest, SmsTemplate } from '@/types';

const mockReferral = {
  id: 'REF-2026-045',
  patientUid: 'RV-2026-012',
  patientName: 'Ahmed Ali',
  fromFacility: 'Rural UHC-1',
  toFacility: 'Dhaka Medical College',
  fromDoctorId: 'dr.rahman@dhaka-uhc.gov.bd',
  news2Score: { total: 7, tier: 'RED' as const, breakdown: { spo2: 3, hr: 2, temp: 0, bpSys: 1, rr: 3, acvpu: 1, o2Therapy: 2 } },
  vitals: { spo2: 85, hr: 118, temp: 37.2, bpSys: 92, bpDia: 60, rr: 28, acvpu: 'V' as const, o2Therapy: true },
  status: 'PENDING' as const,
  priority: 'RED' as const,
  overrideReason: null,
  createdAt: '2026-12-01T10:15:00Z',
  chiefComplaint: 'Severe dyspnea, SpO2 85%, altered mental status',
};

const mockSmsTemplates = [
  { id: 'sms-1', type: 'REFERRAL_URGENT' },
  { id: 'sms-2', type: 'RX_READY' },
];

export default function DoctorReferralPage({ params }: { params: Promise<{ referralId: string }> }) {
  const [smsDrawerOpen, setSmsDrawerOpen] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  const referral = mockReferral;

  const handleAccept = async () => {
    setResolving(true);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    setResolving(false);
    // Navigate back or refresh
  };

  const handleReject = async () => {
    setResolving(true);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    setResolving(false);
  };

  const handleOverride = async () => {
    if (!overrideReason.trim()) return;
    setResolving(true);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    setResolving(false);
  };

  const handleSmsDispatch = async (data: SmsDispatchRequest) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  };

  return (
    <div className="space-y-6">
      <DashboardHeader
        title="Referral Resolution"
        subtitle={`Referral ${referral.id} • ${referral.patientName} (${referral.patientUid})`}
        actions={
          <Button variant="outline" onClick={() => setSmsDrawerOpen(true)}>
            <MessageSquare className="h-4 w-4 mr-2" />
            Dispatch SMS
          </Button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card className="bg-slate-800/50 border-slate-700">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-deep-teal" />
                  Referral Details
                </CardTitle>
                <News2TierBadge tier={referral.news2Score.tier} score={referral.news2Score.total} size="lg" />
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-sm text-slate-400">Patient</p>
                  <p className="font-medium text-white">{referral.patientName}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-400">UID</p>
                  <p className="font-mono text-white">{referral.patientUid}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-400">From Facility</p>
                  <p className="text-white">{referral.fromFacility}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-400">To Facility</p>
                  <p className="text-white">{referral.toFacility || 'Not assigned'}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-400">Referring Doctor</p>
                  <p className="text-slate-300">{referral.fromDoctorId}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-400">Created</p>
                  <p className="text-slate-300">{new Date(referral.createdAt).toLocaleString()}</p>
                </div>
              </div>

              <div className="border-t border-slate-700 pt-4">
                <p className="text-sm text-slate-400 mb-2">Chief Complaint</p>
                <p className="text-white">{referral.chiefComplaint}</p>
              </div>

              <VitalsBreakdownGrid
                vitals={{
                  ...referral.vitals,
                  sqi: { spo2: 95, hr: 92, temp: 98, bp: 88, rr: 90 },
                }}
                news2Score={referral.news2Score.total}
              />

              <div className="flex items-center gap-4 pt-4 border-t border-slate-700">
                <CryptoSignatureBadge status="verified" keyId="esp32-kit-001" timestamp={Date.now()} />
                <span className="text-sm text-slate-400">Verified via ESP32 ECDSA P-256</span>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-slate-800/50 border-slate-700">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-deep-teal" />
                Resolution Actions
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-3">
                <Button
                  variant={referral.status === 'PENDING' ? 'primary' : 'outline'}
                  size="lg"
                  className="flex-1"
                  onClick={handleAccept}
                  disabled={resolving || referral.status !== 'PENDING'}
                >
                  {resolving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle className="h-4 w-4 mr-2" />}
                  Accept Referral
                </Button>
                <Button
                  variant={referral.status === 'PENDING' ? 'destructive' : 'outline'}
                  size="lg"
                  className="flex-1"
                  onClick={handleReject}
                  disabled={resolving || referral.status !== 'PENDING'}
                >
                  {resolving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <X className="h-4 w-4 mr-2" />}
                  Reject Referral
                </Button>
              </div>

              <div className="border-t border-slate-700 pt-4">
                <p className="text-sm text-slate-400 mb-3">Tier Override (Requires Mandatory Reason)</p>
                <div className="flex flex-col sm:flex-row gap-3">
                  <Select
                    placeholder="Override to..."
                    options={[
                      { value: 'YELLOW', label: 'Downgrade to YELLOW' },
                      { value: 'GREEN', label: 'Downgrade to GREEN' },
                    ]}
                    value=""
                    onChange={(e) => console.log(e.target.value)}
                  />
                  <Input
                    placeholder="Mandatory reason for override..."
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    className="flex-1"
                  />
                  <Button
                    variant="outline"
                    onClick={handleOverride}
                    disabled={resolving || !overrideReason.trim()}
                  >
                    Override
                  </Button>
                </div>
              </div>

              {referral.overrideReason && (
                <div className="p-3 bg-news2-yellow/10 border border-news2-yellow/30 rounded-lg">
                  <p className="text-sm text-news2-yellow">
                    <strong>Previous Override:</strong> {referral.overrideReason}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="bg-slate-800/50 border-slate-700">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-deep-teal" />
                Current Status
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="text-center">
                <News2TierBadge tier={referral.news2Score.tier} score={referral.news2Score.total} size="lg" />
                <p className="text-sm text-slate-400 mt-2 capitalize">{referral.status.toLowerCase()}</p>
              </div>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div><p className="text-slate-400">Priority</p><p className="font-medium">{referral.priority}</p></div>
                <div><p className="text-slate-400">NEWS2 Score</p><p className="font-bold text-xl">{referral.news2Score.total}</p></div>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-slate-800/50 border-slate-700">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Pill className="h-5 w-5 text-deep-teal" />
                Rapid Rx Composer
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Button variant="outline" className="w-full" onClick={() => alert('Open Rapid Rx Form')}>
                <Pill className="h-4 w-4 mr-2" />
                Issue Prescription
              </Button>
              <p className="text-xs text-slate-400 text-center mt-2">Fast formulary search + 1+0+1 chips + SMS toggle</p>
            </CardContent>
          </Card>
        </div>
      </div>

      <SmsDispatchDrawer
        open={smsDrawerOpen}
        onOpenChange={setSmsDrawerOpen}
        templates={mockSmsTemplates as SmsTemplate[]}
        patientUid={referral.patientUid}
        referralId={referral.id}
        onDispatch={handleSmsDispatch}
      />
    </div>
  );
}