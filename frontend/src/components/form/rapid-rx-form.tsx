'use client';

import { useState } from 'react';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useRouter } from 'next/navigation';
import { Plus, Trash2, Printer, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useFormulary, useCreatePrescription } from '@/hooks/prescription.hooks';
import { useDispatchSms } from '@/hooks/sms.hooks';
import type { FormularyDrug } from '@/types';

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

const medicineSchema = z.object({
  drugId: z.string().min(1, 'Select a medicine'),
  dosageSchedule: z.string().min(1),
  durationDays: z.number().min(1).max(365),
  mealInstruction: z.string().min(1),
  route: z.string().min(1),
});

const prescriptionSchema = z.object({
  icd10Code: z
    .string()
    .trim()
    .min(1, 'ICD-10 code is required')
    .regex(/^[A-Za-z][0-9A-Za-z.]*$/, 'Invalid ICD-10 code format'),
  diagnosisTitle: z.string().trim().min(1, 'Diagnosis title is required'),
  followUpDate: z.string().optional(),
  doctorNotes: z.string().optional(),
  smsNotify: z.boolean().default(false),
  items: z.array(medicineSchema).min(1, 'Add at least one medicine').max(20),
});

export type RapidRxPayload = z.infer<typeof prescriptionSchema>;

interface RapidRxFormProps {
  encounterId: string;
  patientId: string;
  referralId?: string;
  smsConsent?: boolean;
  onClose: () => void;
}

const inputClass =
  'min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container';

export function RapidRxForm({ encounterId, patientId, smsConsent = false, onClose }: RapidRxFormProps) {
  const router = useRouter();
  const { data: formulary } = useFormulary();
  const createPrescription = useCreatePrescription();
  const dispatchSms = useDispatchSms();
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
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
  const drugs = formulary ?? [];
  const filteredDrugs = drugs.filter(
    (d) =>
      d.genericName.toLowerCase().includes(search.toLowerCase()) ||
      d.name.toLowerCase().includes(search.toLowerCase()) ||
      (d.brandExample ?? '').toLowerCase().includes(search.toLowerCase()),
  );

  const onSubmit = async (data: RapidRxPayload) => {
    setError(null);
    try {
      await createPrescription.mutateAsync({
        encounterId,
        diagnosis: {
          icd10Code: data.icd10Code,
          diagnosisTitle: data.diagnosisTitle,
          clinicalNotes: data.doctorNotes || undefined,
          followUpDate: data.followUpDate || undefined,
        },
        items: data.items.map((item) => ({
          drugId: item.drugId,
          dosageSchedule: item.dosageSchedule,
          durationDays: item.durationDays,
          route: item.route,
          mealInstruction: item.mealInstruction,
        })),
        doctorNotes: data.doctorNotes || undefined,
        validDays: 7,
      });

      if (data.smsNotify && smsConsent) {
        await dispatchSms.mutateAsync({
          patientId,
          encounterId,
          templateCode: 'RX_READY',
          language: 'BN',
        });
      }

      if (typeof window !== 'undefined') {
        window.print();
      }
      router.push('/doctor');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to issue prescription');
    }
  };

  const getDrug = (drugId: string): FormularyDrug | undefined => drugs.find((d) => d.drugId === drugId);

  return (
    <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} className="flex flex-col gap-gutter-lg" noValidate>
      {error && (
        <div className="bg-danger-container border border-danger rounded p-gutter-md font-label text-label-lg text-on-danger-container" role="alert">
          {error}
        </div>
      )}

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
                      value={search}
                      onFocus={() => setActiveDrugIndex(index)}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setActiveDrugIndex(index);
                      }}
                    />
                    {activeDrugIndex === index && search.length > 0 && (
                      <div className="max-h-48 overflow-y-auto bg-surface-lowest border border-outline rounded z-10">
                        {filteredDrugs.slice(0, 20).map((d) => (
                          <button
                            key={d.drugId}
                            type="button"
                            onClick={() => {
                              setValue(`items.${index}.drugId`, d.drugId);
                              setSearch('');
                              setActiveDrugIndex(null);
                            }}
                            className="w-full text-left px-gutter-md py-gutter-sm hover:bg-primary-container flex flex-col"
                          >
                            <span className="font-body text-body-md text-on-surface">{d.name}</span>
                            <span className="font-mono text-mono-sm text-on-surface-variant">
                              {d.genericName} · {d.strengthLabel} · {d.dosageForm}
                            </span>
                          </button>
                        ))}
                        {filteredDrugs.length === 0 && (
                          <p className="px-gutter-md py-gutter-sm font-body text-body-md text-on-surface-variant">No matches</p>
                        )}
                      </div>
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
          className="self-start"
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
            <span className="font-body text-body-md text-on-surface">Send Zero-PHI RX_READY SMS (Bangla) to patient</span>
          </label>
        ) : (
          <p className="font-body text-body-md text-on-surface-variant">SMS not available — patient has not consented.</p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-gutter-md">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="lg" loading={createPrescription.isPending}>
            {createPrescription.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Printer className="h-4 w-4 mr-2" />}
            Prescribe &amp; Auto-Print
          </Button>
        </div>
      </section>
    </form>
  );
}