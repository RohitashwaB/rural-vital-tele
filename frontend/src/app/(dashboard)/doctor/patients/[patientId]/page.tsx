'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ArrowLeft, ShieldCheck, ShieldAlert, Loader2, QrCode, Pill, Stethoscope } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CryptoSignatureBadge } from '@/components/common/CryptoSignatureBadge';
import { CardScannerModal } from '@/components/clinical/CardScannerModal';
import { usePatientClinicalView } from '@/hooks/patient.hooks';
import { usePatientPrescriptions } from '@/hooks/prescription.hooks';
import type { VerificationResult } from '@/lib/webCryptoVerifier';

function computeAge(dateOfBirth: string): number | null {
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;
  const diff = Date.now() - dob.getTime();
  return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
}

const cardStatusVariant = (status: string) =>
  status === 'ACTIVE' ? 'success' : status === 'LOST' ? 'warning' : status === 'REPLACED' ? 'primary' : 'error';

export default function DoctorPatientPage({ params }: { params: Promise<{ patientId: string }> }) {
  const [resolvedParams, setResolvedParams] = useState<{ patientId: string } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [verification, setVerification] = useState<VerificationResult | null>(null);

  useEffect(() => {
    void params.then(setResolvedParams);
  }, [params]);

  const patientId = resolvedParams?.patientId || '';
  const { data: patient, isLoading } = usePatientClinicalView(patientId);
  const { data: prescriptionsData } = usePatientPrescriptions({ patientId, limit: 50 });

  const p = patient;
  const prescriptions = (prescriptionsData?.data) ?? [];
  const age = p?.dateOfBirth ? computeAge(p.dateOfBirth) : null;

  const cryptoStatus = verification ? (verification.valid ? 'verified' : 'failed') : p ? 'pending' : 'pending';

  if (!resolvedParams) {
    return (
      <div className="flex items-center justify-center min-h-[400px] text-on-surface-variant">
        <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading patient…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Minimalist Top Bar */}
      <header className="bg-surface-lowest border-b border-outline sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-page-margin py-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-md">
            <Link
              href="/doctor"
              aria-label="Back to Patient Roll"
              className="inline-flex items-center justify-center gap-gutter-xs min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-label transition-colors duration-state-change ease-state-change hover:bg-surface-container"
            >
              <ArrowLeft className="h-5 w-5" />
              <span className="text-label-lg">Roll</span>
            </Link>
            <div className="flex flex-col">
              <h1 className="font-title text-title-lg text-on-surface">{p?.fullName ?? 'Patient Clinical Record'}</h1>
              <span className="text-body-md text-on-surface-variant">Patient Status &amp; Cryptographic Clinical Record</span>
            </div>
          </div>

          <Button variant="with-icon" onClick={() => setScannerOpen(true)}>
            <QrCode className="h-5 w-5 mr-2" />
            Verify Walk-In Card
          </Button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-page-margin py-gutter-xl flex flex-col gap-gutter-lg">
        {isLoading && (
          <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
            Loading patient record…
          </Card>
        )}

        {p && (
          <>
            {/* Patient Identity Header */}
            <section
              aria-label="Patient Identity"
              className="bg-surface-lowest border border-primary rounded-md p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md"
            >
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <h2 className="font-headline text-headline-lg text-on-surface">{p.fullName}</h2>
                  <Badge variant="primary">{p.sex}</Badge>
                  {p.bloodGroup !== 'UNKNOWN' && <Badge variant="outline">{p.bloodGroup.replace('_', ' ')}</Badge>}
                </div>
                <p className="font-mono text-mono-md text-on-surface-variant tabular-nums">
                  {age != null ? `${age} yrs` : 'Age unknown'} · {p.villageName && p.villageName !== '—' ? p.villageName : '—'}, {p.upazila} · {p.phoneE164}
                </p>
              </div>
              <div className="flex flex-col items-end gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface-variant">Smart Card</span>
                {p.cards.length > 0 ? (
                  <div className="flex flex-wrap gap-gutter-sm justify-end">
                    {p.cards.map((card) => (
                      <Badge key={card.cardId} variant={cardStatusVariant(card.cardStatus)}>
                        {card.cardStatus}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <Badge variant="outline">No Card</Badge>
                )}
              </div>
            </section>

            {/* Cryptographic Provenance Banner */}
            <section
              aria-label="Cryptographic Provenance"
              className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md"
            >
              <div className="flex items-center gap-gutter-md">
                <div className="w-11 h-11 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                  {verification && !verification.valid ? (
                    <ShieldAlert className="h-6 w-6 text-danger" />
                  ) : (
                    <ShieldCheck className="h-6 w-6 text-primary" />
                  )}
                </div>
                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-title text-title-md text-on-surface">
                    {verification
                      ? verification.valid
                        ? 'ECDSA P-256 Signature Verified'
                        : 'Signature Verification Failed'
                      : 'Awaiting Card Verification'}
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    {verification
                      ? verification.valid
                        ? `Key ID: ${verification.keyId} · Verified ${new Date(verification.verifiedAt).toLocaleTimeString()}`
                        : verification.error
                      : 'Scan the patient smart card to verify the DS3231-signed CBOR payload against cached JWKS.'}
                  </span>
                </div>
              </div>
              <CryptoSignatureBadge
                status={cryptoStatus}
                keyId={verification?.keyId || undefined}
                timestamp={verification?.verifiedAt}
              />
            </section>

            {/* Longitudinal Prescriptions */}
            <section
              aria-label="Longitudinal Prescriptions"
              className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md"
            >
              <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <h2 className="font-headline text-headline-md text-on-surface flex items-center gap-gutter-sm">
                  <Stethoscope className="h-5 w-5 text-primary" /> Longitudinal Prescriptions
                </h2>
                <span className="font-mono text-mono-sm text-on-surface-variant">GET /api/v1/prescriptions?patientId</span>
              </header>

              {prescriptions.length === 0 ? (
                <p className="text-body-md text-on-surface-variant">No prior prescriptions recorded for this patient.</p>
              ) : (
                <div className="flex flex-col gap-gutter-card">
                  {prescriptions.map((rx) => (
                    <Card key={rx.prescriptionId} variant="filled" className="p-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
                      <div className="flex items-center gap-gutter-md">
                        <div className="w-11 h-11 rounded bg-primary/10 flex items-center justify-center shrink-0">
                          <Pill className="h-5 w-5 text-primary" />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="font-mono text-mono-md text-on-surface">{rx.prescriptionCode}</span>
                          <span className="font-body text-body-md text-on-surface-variant truncate">
                            {rx.diagnosis.icd10Code} — {rx.diagnosis.diagnosisTitle}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-gutter-xs">
                        <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                          {new Date(rx.issuedAt).toLocaleDateString()} · {rx.items.length} item(s)
                        </span>
                        <Link
                          href="/doctor"
                          className="font-label text-label-md text-primary hover:underline"
                        >
                          Issued by Dr. {rx.doctorUserId.slice(0, 8)}
                        </Link>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {!isLoading && !p && (
          <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
            Patient record not found.
          </Card>
        )}
      </main>

      <CardScannerModal
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onVerify={(result) => setVerification(result)}
      />
    </div>
  );
}