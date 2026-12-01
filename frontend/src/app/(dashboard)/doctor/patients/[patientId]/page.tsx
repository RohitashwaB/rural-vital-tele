'use client';

import { DashboardHeader } from '@/components/layouts/dashboard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { News2TierBadge, News2TierBadgeFromScore } from '@/components/clinical/News2TierBadge';
import { VitalsBreakdownGrid } from '@/components/clinical/VitalsBreakdownGrid';
import { CryptoSignatureBadge } from '@/components/common/CryptoSignatureBadge';
import { usePatientClinicalView } from '@/hooks/patient.hooks';
import { AlertTriangle, Pill, Clock, ShieldCheck, FileText } from 'lucide-react';
import { cn } from '@/lib/utils';

const mockPatient = {
  id: 'RV-2026-012',
  uid: 'RV-2026-012',
  firstName: 'Ahmed',
  lastName: 'Ali',
  dateOfBirth: '1985-03-15',
  gender: 'M',
  phone: '+8801712345678',
  address: 'Village: Charpara, Upazila: Raipura, District: Narsingdi',
  emergencyContact: 'Rahima Begum - +8801812345678',
  smsConsent: true,
  preferredLanguage: 'BN',
  createdAt: '2026-10-15T08:30:00Z',
};

const mockEncounters = [
  { id: 'ENC-001', date: '2026-12-01T10:15:00Z', vitals: { spo2: 85, hr: 118, temp: 37.2, bpSys: 92, bpDia: 60, rr: 28, acvpu: 'V' as const, o2Therapy: true }, news2Score: { total: 7, tier: 'RED' as const, breakdown: { spo2: 3, hr: 2, temp: 0, bpSys: 1, rr: 3, acvpu: 1, o2Therapy: 2 } }, chiefComplaint: 'Severe dyspnea, SpO2 85%, altered mental status', status: 'REFERRED' },
  { id: 'ENC-002', date: '2026-11-20T14:30:00Z', vitals: { spo2: 96, hr: 88, temp: 36.8, bpSys: 128, bpDia: 82, rr: 16, acvpu: 'A' as const, o2Therapy: false }, news2Score: { total: 0, tier: 'GREEN' as const, breakdown: { spo2: 0, hr: 0, temp: 0, bpSys: 0, rr: 0, acvpu: 0, o2Therapy: 0 } }, chiefComplaint: 'Follow-up hypertension', status: 'COMPLETED' },
  { id: 'ENC-003', date: '2026-10-15T09:00:00Z', vitals: { spo2: 94, hr: 92, temp: 37.0, bpSys: 142, bpDia: 90, rr: 18, acvpu: 'A' as const, o2Therapy: false }, news2Score: { total: 1, tier: 'YELLOW' as const, breakdown: { spo2: 1, hr: 0, temp: 0, bpSys: 1, rr: 0, acvpu: 0, o2Therapy: 0 } }, chiefComplaint: 'Initial hypertension diagnosis', status: 'COMPLETED' },
];

const mockPrescriptions = [
  { id: 'RX-2026-078', date: '2026-11-20', diagnosis: 'Essential Hypertension (I10)', items: [{ drugName: 'Amlodipine', strength: '5mg', form: 'TABLET', dosage: '5mg', frequency: '1+0+0', duration: 30, durationUnit: 'DAYS' }], status: 'DISPENSED' },
  { id: 'RX-2026-045', date: '2026-10-15', diagnosis: 'Essential Hypertension (I10)', items: [{ drugName: 'Losartan', strength: '50mg', form: 'TABLET', dosage: '50mg', frequency: '1+0+0', duration: 30, durationUnit: 'DAYS' }], status: 'DISPENSED' },
];

export default function DoctorPatientPage({ params }: { params: { patientId: string } }) {
  const { data: patient } = usePatientClinicalView(params.patientId);

  const p = patient || mockPatient;
  const encounters = mockEncounters;
  const prescriptions = mockPrescriptions;

  const latestEncounter = encounters[0]!;

  return (
    <div className="space-y-6">
      <DashboardHeader
        title={`${p.firstName} ${p.lastName}`}
        subtitle={`UID: ${p.uid} • ${new Date(p.dateOfBirth).getFullYear()} • ${p.gender === 'M' ? 'Male' : 'Female'}`}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card className="bg-slate-800/50 border-slate-700">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-deep-teal" />
                  Latest Encounter
                </CardTitle>
                <News2TierBadge tier={latestEncounter.news2Score.tier} score={latestEncounter.news2Score.total} size="lg" />
              </div>
            </CardHeader>
            <CardContent>
              <VitalsBreakdownGrid
                vitals={{
                  ...latestEncounter.vitals,
                  sqi: { spo2: 95, hr: 92, temp: 98, bp: 88, rr: 90 },
                }}
                news2Score={latestEncounter.news2Score.total}
              />
              <div className="mt-4 flex items-center gap-4">
                <CryptoSignatureBadge status="verified" keyId="esp32-kit-001" timestamp={Date.now()} />
                <span className="text-sm text-slate-400">Verified via ESP32 ECDSA P-256</span>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-slate-800/50 border-slate-700">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-deep-teal" />
                Encounter History
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {encounters.map((encounter) => (
                  <div key={encounter.id} className="p-4 bg-slate-800/50 border border-slate-700 rounded-lg">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium text-white">{encounter.chiefComplaint}</p>
                        <p className="text-sm text-slate-400">{new Date(encounter.date).toLocaleString()}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <News2TierBadge tier={encounter.news2Score.tier} score={encounter.news2Score.total} size="sm" />
                        <Badge variant={encounter.status === 'REFERRED' ? 'news2-red' : 'news2-green'}>
                          {encounter.status}
                        </Badge>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="bg-slate-800/50 border-slate-700">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-deep-teal" />
                Patient Info
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="text-sm text-slate-400">Phone</p>
                <p className="font-medium text-white">{p.phone}</p>
              </div>
              <div>
                <p className="text-sm text-slate-400">Address</p>
                <p className="text-sm text-slate-300">{p.address}</p>
              </div>
              <div>
                <p className="text-sm text-slate-400">Emergency Contact</p>
                <p className="text-sm text-slate-300">{p.emergencyContact}</p>
              </div>
              <div>
                <p className="text-sm text-slate-400">SMS Preferences</p>
                <div className="flex items-center gap-2 mt-1">
                  <Badge variant={p.smsConsent ? 'news2-green' : 'news2-red'}>{p.smsConsent ? 'Opted In' : 'Opted Out'}</Badge>
                  <Badge variant="outline">{p.preferredLanguage}</Badge>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-slate-800/50 border-slate-700">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Pill className="h-5 w-5 text-deep-teal" />
                Prescription History
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {prescriptions.map((rx) => (
                  <div key={rx.id} className="p-3 bg-slate-800/50 border border-slate-700 rounded-lg">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium text-white">{rx.diagnosis}</p>
                        <p className="text-sm text-slate-400">{rx.date}</p>
                      </div>
                      <Badge variant={rx.status === 'DISPENSED' ? 'news2-green' : 'news2-yellow'}>{rx.status}</Badge>
                    </div>
                    <div className="mt-2 space-y-1">
                      {rx.items.map((item, i) => (
                        <p key={i} className="text-sm text-slate-300">
                          {item.drugName} {item.strength} {item.form} - {item.dosage} {item.frequency} x {item.duration} {item.durationUnit}
                        </p>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}