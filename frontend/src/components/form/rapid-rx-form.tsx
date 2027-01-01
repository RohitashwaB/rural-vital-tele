'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2, Printer, Loader2, CheckCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useFormulary, useCreatePrescription } from '@/hooks/prescription.hooks';
import { useDispatchSms } from '@/hooks/sms.hooks';
import { useCurrentUser } from '@/hooks/auth.hooks';
import { executeRapidRxSubmission, prescriptionSchema, type RapidRxPayload } from '@/lib/rapidRx';
import type { FormularyDrug } from '@/types';

export type { RapidRxPayload };

const FREQUENCY_OPTIONS = ['1+0+1', '1+1+1', '0+0+1', '1+0+0', '0+1+0'] as const;
const DURATION_OPTIONS = [3, 5, 7, 14, 30] as const;
const MEAL_OPTIONS = [
  { value: 'AFTER_MEAL', label: 'After Meal' },
  { value: 'BEFORE_MEAL', label: 'Before Meal' },
  { value: 'WITH_MEAL', label: 'With Meal' },
] as const;
const ROUTE_OPTIONS = [
  { value: 'ORAL', label: 'Oral' },
  { value: 'IV', label: 'IV' },
  { value: 'IM', label: 'IM' },
  { value: 'INHALATION', label: 'Inhalation' },
  { value: 'TOPICAL', label: 'Topical' },
] as const;

interface RapidRxFormProps {
  encounterId: string;
  patientId: string;
  patientName?: string;
  patientAge?: string | number | null;
  patientSex?: string;
  referralId?: string;
  smsConsent?: boolean;
  smsLanguage?: 'BN' | 'EN';
  onClose: () => void;
}

const inputClass =
  'min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container';

export function RapidRxForm({ encounterId, patientId, patientName, patientAge, patientSex, smsConsent = false, smsLanguage = 'BN', onClose }: RapidRxFormProps) {
  const { data: formulary } = useFormulary();
  const createPrescription = useCreatePrescription();
  const dispatchSms = useDispatchSms();
  const { user } = useCurrentUser();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [prescriptionCreated, setPrescriptionCreated] = useState(false);
  const [smsError, setSmsError] = useState<string | null>(null);
  const [smsRetrySucceeded, setSmsRetrySucceeded] = useState(false);
  const [submittedPrescription, setSubmittedPrescription] = useState<{ prescriptionId: string; prescriptionCode: string; patientName: string; patientAgeSex: string; diagnosisTitle: string; icd10Code: string; followUpDate: string | undefined; doctorNotes: string | undefined; items: Array<{ drugName: string; dosageSchedule: string; durationDays: number; mealInstruction: string; route: string }> } | null>(null);
  const [searchByIndex, setSearchByIndex] = useState<Record<number, string>>({});
  const [activeDrugIndex, setActiveDrugIndex] = useState<number | null>(null);

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<RapidRxPayload>({
    resolver: zodResolver(prescriptionSchema),
    defaultValues: {
      icd10Code: '',
      diagnosisTitle: '',
      doctorNotes: '',
      smsNotify: false,
      items: [{ drugId: '', dosageSchedule: '1+0+1', durationDays: 5, mealInstruction: 'AFTER_MEAL', route: 'ORAL' }],
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const drugs = Array.isArray(formulary) ? formulary : (formulary as { data?: FormularyDrug[] } | undefined)?.data ?? [];
  const drugName = (d: FormularyDrug) => d.genericName ?? (d as { generic_name?: string }).generic_name ?? '';
  const brandName = (d: FormularyDrug) => d.name ?? (d as { brandName?: string }).brandName ?? (d as { brand_name?: string }).brand_name ?? '';
  const strengthLabel = (d: FormularyDrug) => d.strengthLabel ?? (d as { strength?: string }).strength ?? '';
  const dosageForm = (d: FormularyDrug) => d.dosageForm ?? (d as { dosage_form?: string }).dosage_form ?? '';
  const selectedDrugIds = fields.map((_, i) => watch(`items.${i}.drugId`)).filter(Boolean);
  const activeSearch = activeDrugIndex != null ? (searchByIndex[activeDrugIndex] ?? '') : '';
  const filteredDrugs = drugs.filter((d) => {
    const id = d.drugId;
    if (activeDrugIndex != null && selectedDrugIds.includes(id) && watch(`items.${activeDrugIndex}.drugId`) !== id) return false;
    const q = activeSearch.toLowerCase();
    return (
      drugName(d).toLowerCase().includes(q) ||
      brandName(d).toLowerCase().includes(q) ||
      (d.brandExample ?? '').toLowerCase().includes(q)
    );
  });

  const handleRetrySms = async () => {
    setSmsError(null);
    setSmsRetrySucceeded(false);
    try {
      await dispatchSms.mutateAsync({
        patientId,
        encounterId,
        prescriptionId: submittedPrescription?.prescriptionId,
        templateCode: 'RX_READY',
        language: smsLanguage,
      });
      setSmsRetrySucceeded(true);
    } catch (e) {
      setSmsError(e instanceof Error ? e.message : 'Failed to send RX_READY SMS');
    }
  };

  const onSubmit = async (data: RapidRxPayload) => {
    if (prescriptionCreated || createPrescription.isPending) return;
    setError(null);
    setFieldErrors({});
    setSmsError(null);
    setSmsRetrySucceeded(false);

    const outcome = await executeRapidRxSubmission({
      encounterId,
      patientId,
      smsConsent,
      smsLanguage,
      alreadyCreated: prescriptionCreated,
      isPending: createPrescription.isPending,
      data,
      createPrescription: (input) => createPrescription.mutateAsync(input),
      dispatchSms: (input) => dispatchSms.mutateAsync(input),
    });

    if (outcome.status === 'skipped') return;
    if (outcome.status === 'error') {
      setFieldErrors(outcome.fieldErrors);
      setError(outcome.error);
      setTimeout(() => {
        const banner = document.querySelector('.rx-error-banner');
        if (banner) (banner as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 0);
      return;
    }

    const { created, smsError: nextSmsError } = outcome;
    setPrescriptionCreated(true);
    setSubmittedPrescription({
      prescriptionId: created.prescriptionId,
      prescriptionCode: created.prescriptionCode,
      patientName: patientName ?? patientId,
      patientAgeSex: `${patientAge ?? '—'} yrs · ${patientSex ?? '—'}`,
      diagnosisTitle: data.diagnosisTitle,
      icd10Code: data.icd10Code,
      followUpDate: data.followUpDate,
      doctorNotes: data.doctorNotes || undefined,
      items: data.items.map((item) => {
        const drug = getDrug(item.drugId);
        return {
          drugName: drug ? `${drug.genericName} · ${strengthLabel(drug)}` : item.drugId,
          dosageSchedule: item.dosageSchedule,
          durationDays: item.durationDays,
          mealInstruction: item.mealInstruction.replace(/_/g, ' '),
          route: item.route,
        };
      }),
    });

    if (nextSmsError) {
      setSmsError(nextSmsError);
    }

    if (typeof window !== 'undefined') {
      setTimeout(() => window.print(), 200);
    }
  };

  const getDrug = (drugId: string): FormularyDrug | undefined => drugs.find((d) => d.drugId === drugId || (d as { drug_id?: string }).drug_id === drugId);

  // Fallback prescription data read from current form values (used by the print slip before/without submission)
  const printPrescription = submittedPrescription ?? {
    patientName: patientName ?? patientId,
    patientAgeSex: `${patientAge ?? '—'} yrs · ${patientSex ?? '—'}`,
    diagnosisTitle: watch('diagnosisTitle') || '',
    icd10Code: watch('icd10Code') || '',
    followUpDate: watch('followUpDate') || undefined,
    doctorNotes: watch('doctorNotes') || undefined,
    items: fields.map((f, i) => {
      const drug = getDrug(watch(`items.${i}.drugId`));
      return {
        drugName: drug ? `${drug.genericName} · ${strengthLabel(drug)}` : (watch(`items.${i}.drugId`) || ''),
        dosageSchedule: watch(`items.${i}.dosageSchedule`) || '',
        durationDays: watch(`items.${i}.durationDays`) || 0,
        mealInstruction: (watch(`items.${i}.mealInstruction`) || '').replace(/_/g, ' '),
        route: watch(`items.${i}.route`) || '',
      };
    }),
  };

  return (
    <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} className="flex flex-col gap-gutter-lg" noValidate>
      {prescriptionCreated ? (
        <>
          <div className="bg-success-container border border-success rounded-lg p-gutter-lg text-center flex flex-col items-center gap-gutter-md print:hidden">
            <div className="bg-white rounded-full p-gutter-md inline-flex items-center justify-center text-success">
              <CheckCircle className="h-8 w-8" />
            </div>
            <h3 className="font-title text-title-lg text-on-surface">Prescription Issued</h3>
            <p className="font-body text-body-md text-on-surface-variant max-w-sm">
              The prescription has been created successfully and sent to print. The printable slip is shown below.
            </p>
            {smsError ? (
              <div
                role="alert"
                className="bg-warning-container border border-warning-accent text-on-warning-container rounded-md p-gutter-md flex flex-col items-center gap-gutter-sm max-w-md w-full"
              >
                <p className="font-body text-body-md">
                  Prescription saved, but SMS notification failed: {smsError}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={dispatchSms.isPending}
                  onClick={() => void handleRetrySms()}
                >
                  Retry SMS
                </Button>
              </div>
            ) : smsRetrySucceeded ? (
              <p role="status" className="font-label text-label-md text-on-success-container">
                RX_READY SMS sent.
              </p>
            ) : null}
            <div className="flex flex-col sm:flex-row items-center gap-gutter-md mt-gutter-md print:hidden">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPrescriptionCreated(false);
                  setSubmittedPrescription(null);
                  setSmsError(null);
                  setSmsRetrySucceeded(false);
                  onClose();
                }}
              >
                Done / Back to Patient Roll
              </Button>
              <Button type="button" variant="primary" onClick={() => { setTimeout(() => window.print(), 100); }}>
                Print Prescription Again
              </Button>
            </div>
          </div>
        </>
      ) : (
        <>
        {/* 1. ICD-10 Diagnosis */}
      <section className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <h3 className="font-title text-title-lg text-on-surface">1. ICD-10 Diagnosis</h3>
          <span className="font-label text-label-md text-primary">Zero-Typing Select</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">ICD-10 Code</span>
            <input className={inputClass} placeholder="e.g. J18.9" {...register('icd10Code')} />
            {errors.icd10Code && <span className="font-label text-label-md text-danger">{errors.icd10Code.message}</span>}
          </label>
          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Diagnosis Title</span>
            <input className={inputClass} placeholder="e.g. Pneumonia, unspecified" {...register('diagnosisTitle')} />
            {errors.diagnosisTitle && <span className="font-label text-label-md text-danger">{errors.diagnosisTitle.message}</span>}
          </label>
        </div>
        <label className="flex flex-col gap-gutter-xs sm:max-w-xs">
          <span className="font-label text-label-md text-on-surface-variant">Follow-Up Date (optional)</span>
          <input type="date" className={inputClass} {...register('followUpDate')} />
        </label>
      </section>

      {/* 2. Formulary Medicines */}
      <section className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <h3 className="font-title text-title-lg text-on-surface">2. Formulary Medicines</h3>
          <span className="font-label text-label-md text-on-surface-variant">{fields.length}/20 items</span>
        </div>

        <div className="flex flex-col gap-gutter-card">
          {fields.map((field, index) => {
            const drug = getDrug(watch(`items.${index}.drugId`));
            return (
              <div key={field.id} className="bg-surface-container border border-outline rounded p-gutter-md flex flex-col gap-gutter-md">
                <div className="flex items-start gap-gutter-md">
                  <div className="flex-1 min-w-0 flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface-variant">Search Formulary Drug</span>
                    <input
                      className={inputClass}
                      placeholder="Search generic / brand name…"
                      value={searchByIndex[index] ?? ''}
                      disabled={!!watch(`items.${index}.drugId`)}
                      onFocus={() => setActiveDrugIndex(index)}
                      onChange={(e) => {
                        setSearchByIndex((prev) => ({ ...prev, [index]: e.target.value }));
                        setActiveDrugIndex(index);
                      }}
                    />
                    {activeDrugIndex === index && (searchByIndex[index] ?? '').length > 0 && !watch(`items.${index}.drugId`) && (
                      <div className="max-h-48 overflow-y-auto bg-surface-lowest border border-outline rounded z-10">
                        {filteredDrugs.slice(0, 20).map((d) => (
                          <button
                            key={d.drugId}
                            type="button"
                            onClick={() => {
                              setValue(`items.${index}.drugId`, d.drugId);
                              setSearchByIndex((prev) => ({ ...prev, [index]: '' }));
                              setActiveDrugIndex(null);
                            }}
                            className="w-full text-left px-gutter-md py-gutter-sm hover:bg-primary-container flex flex-col"
                          >
                            <span className="font-body text-body-md text-on-surface">{brandName(d)}</span>
                            <span className="font-mono text-mono-sm text-on-surface-variant">
                              {drugName(d)} · {strengthLabel(d)} · {dosageForm(d)}
                            </span>
                          </button>
                        ))}
                        {filteredDrugs.length === 0 && (
                          <p className="px-gutter-md py-gutter-sm font-body text-body-md text-on-surface-variant">No matches</p>
                        )}
                      </div>
                    )}
                    {watch(`items.${index}.drugId`) && (
                      <button
                        type="button"
                        onClick={() => {
                          setValue(`items.${index}.drugId`, '');
                          setSearchByIndex((prev) => ({ ...prev, [index]: '' }));
                          setActiveDrugIndex(index);
                        }}
                        className="self-start text-sm text-primary underline print:hidden"
                      >
                        Change
                      </button>
                    )}
                    <input type="hidden" {...register(`items.${index}.drugId`)} />
                    {errors.items?.[index]?.drugId && (
                      <span className="font-label text-label-md text-danger">{errors.items?.[index]?.drugId?.message}</span>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="danger"
                    size="icon"
                    onClick={() => remove(index)}
                    disabled={fields.length === 1}
                    aria-label="Remove medicine"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>

                {drug && (
                  <div className="flex flex-wrap gap-gutter-xs">
                    <span className="font-mono text-mono-sm text-primary bg-primary-container border border-primary rounded-full px-gutter-sm py-gutter-xs">
                      {drug.genericName} {drug.strengthLabel}
                    </span>
                    {drug.isEssentialList && (
                      <span className="font-mono text-mono-sm text-on-success-container bg-success-container border border-primary rounded-full px-gutter-sm py-gutter-xs">
                        Essential
                      </span>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface-variant">Dosage Schedule</span>
                    <div className="flex flex-wrap gap-gutter-sm">
                      {FREQUENCY_OPTIONS.map((freq) => {
                        const selected = watch(`items.${index}.dosageSchedule`) === freq;
                        return (
                          <button
                            key={freq}
                            type="button"
                            onClick={() => setValue(`items.${index}.dosageSchedule`, freq)}
                            className={
                              'min-h-10 px-gutter-md rounded font-mono text-mono-sm border ' +
                              (selected
                                ? 'bg-primary text-on-primary border-primary'
                                : 'bg-surface-lowest text-on-surface border-outline hover:bg-primary-container')
                            }
                          >
                            {freq}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface-variant">Duration</span>
                    <div className="flex flex-wrap gap-gutter-sm">
                      {DURATION_OPTIONS.map((days) => {
                        const selected = watch(`items.${index}.durationDays`) === days;
                        return (
                          <button
                            key={days}
                            type="button"
                            onClick={() => setValue(`items.${index}.durationDays`, days)}
                            className={
                              'min-h-10 px-gutter-md rounded font-mono text-mono-sm border ' +
                              (selected
                                ? 'bg-primary text-on-primary border-primary'
                                : 'bg-surface-lowest text-on-surface border-outline hover:bg-primary-container')
                            }
                          >
                            {days}d
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface-variant">Meal Instruction</span>
                    <select className={inputClass} {...register(`items.${index}.mealInstruction`)}>
                      {MEAL_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface-variant">Route</span>
                    <select className={inputClass} {...register(`items.${index}.route`)}>
                      {ROUTE_OPTIONS.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            );
          })}
        </div>

        <Button
          type="button"
          variant="secondary"
          onClick={() => append({ drugId: '', dosageSchedule: '1+0+1', durationDays: 5, mealInstruction: 'AFTER_MEAL', route: 'ORAL' })}
          disabled={fields.length >= 20}
          className="self-start print:hidden"
        >
          <Plus className="h-4 w-4 mr-2" />
          Add Another Medicine
        </Button>
      </section>

      {/* 3. Clinical Notes */}
      <section className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <h3 className="font-title text-title-lg text-on-surface">3. Clinical Notes &amp; Advice</h3>
        <textarea
          rows={3}
          className="p-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
          placeholder="Patient instructions, danger signs to return immediately, and follow-up advice…"
          {...register('doctorNotes')}
        />
      </section>

      {/* 4. Zero-PHI SMS + Submit */}
      <section className="bg-surface-lowest border border-primary rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        {smsConsent ? (
          <label className="flex items-center gap-gutter-sm cursor-pointer">
            <input type="checkbox" {...register('smsNotify')} className="h-5 w-5 rounded border-outline text-primary focus:ring-primary" />
            <span className="font-body text-body-md text-on-surface">Send Zero-PHI RX_READY SMS ({smsLanguage === 'EN' ? 'English' : 'Bangla'}) to patient</span>
          </label>
        ) : (
          <p className="font-body text-body-md text-on-surface-variant">SMS not available — patient has not consented.</p>
        )}

        <div className="flex flex-col gap-gutter-sm">
          {error || Object.keys(fieldErrors).length > 0 ? (
            <div className="rx-error-banner bg-danger-container border border-danger rounded p-gutter-md font-label text-label-lg text-on-danger-container print:hidden" role="alert">
              {error}
              {Object.keys(fieldErrors).length > 0 && (
                <ul className="list-disc pl-4 mt-gutter-sm space-y-gutter-xs text-on-danger-container">
                  {Object.entries(fieldErrors).map(([key, message]) => (
                    <li key={key} className="font-label text-label-md text-on-danger-container">
                      {key}: {message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-gutter-md">
            <Button type="button" variant="outline" onClick={onClose} className="print:hidden">
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="lg" loading={createPrescription.isPending} className="print:hidden">
              {createPrescription.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Printer className="h-4 w-4 mr-2" />}
              Prescribe &amp; Auto-Print
            </Button>
          </div>
        </div>
      </section>
        </>
      )}

      {/* Printable prescription slip (rendered into document.body so modal CSS cannot hide it) */}
      {typeof document !== 'undefined'
        ? createPortal(
            <div id="rx-print-slip" className="hidden print:block p-8 bg-white text-black max-w-2xl mx-auto print:slip">
              <div className="border-b-2 border-slate-800 pb-4 mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl font-bold text-black mb-1">{user?.facilityName || 'Rural Vitals Health Complex'}</h1>
                  <p className="text-sm text-slate-600">Prescription Slip · Issued on {new Date().toLocaleDateString()} {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-sm text-slate-600">RX Ref: <span className="font-bold text-black">{submittedPrescription?.prescriptionCode ?? encounterId}</span></p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                <div>
                  <p className="font-semibold text-slate-700 mb-1">Patient</p>
                  <p className="text-lg text-black font-medium">{printPrescription?.patientName}</p>
                  <p className="text-sm text-slate-600">{printPrescription?.patientAgeSex}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-700 mb-1">Diagnosis</p>
                  <p className="text-lg text-black font-medium">{printPrescription?.diagnosisTitle}</p>
                  <p className="text-sm text-slate-600">ICD-10: {printPrescription?.icd10Code}</p>
                  {printPrescription?.followUpDate && (
                    <p className="text-sm text-slate-600">Follow-up: {printPrescription.followUpDate}</p>
                  )}
                </div>
              </div>

              <div className="mb-6">
                <p className="font-semibold text-slate-700 mb-2">Rx Medicines</p>
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-slate-300">
                      <th className="text-xs font-semibold text-slate-600 pb-2">#</th>
                      <th className="text-xs font-semibold text-slate-600 pb-2 pl-2">Medicine</th>
                      <th className="text-xs font-semibold text-slate-600 pb-2">Schedule</th>
                      <th className="text-xs font-semibold text-slate-600 pb-2">Duration</th>
                      <th className="text-xs font-semibold text-slate-600 pb-2">Meal</th>
                      <th className="text-xs font-semibold text-slate-600 pb-2">Route</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(printPrescription?.items ?? []).map((item, i) => (
                      <tr key={i} className="border-b border-slate-100 last:border-0">
                        <td className="py-2 text-sm font-mono text-slate-700">{i + 1}</td>
                        <td className="py-2 text-sm text-black pl-2">{item.drugName}</td>
                        <td className="py-2 text-sm text-black font-mono">{item.dosageSchedule}</td>
                        <td className="py-2 text-sm text-black font-mono">{item.durationDays} days</td>
                        <td className="py-2 text-sm text-black capitalize">{item.mealInstruction}</td>
                        <td className="py-2 text-sm text-black uppercase">{item.route}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {printPrescription?.doctorNotes && (
                <div className="border border-slate-200 rounded-lg p-4 mb-6">
                  <p className="font-semibold text-slate-700 mb-2">Clinical Notes &amp; Advice</p>
                  <p className="text-sm text-slate-800 whitespace-pre-wrap">{printPrescription?.doctorNotes}</p>
                </div>
              )}

              <div className="border-t border-slate-300 pt-6 mt-8 flex justify-between items-end">
                <div className="flex flex-col">
                  <p className="text-sm text-slate-600 mb-1">Prescribing Doctor</p>
                  <p className="text-sm font-semibold text-black">
                    {user?.fullName || 'Attending Physician'}
                  </p>
                  <div className="h-8 w-32 border-b border-slate-600 mt-2"></div>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500">Zero-PHI Prescription Slip</p>
                  <p className="text-xs text-slate-500">Generated electronically · No patient identifiers stored</p>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}

    </form>
  );
}