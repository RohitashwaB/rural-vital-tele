'use client';

import { useState } from 'react';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useFormulary } from '@/hooks/prescription.hooks';
import type { DrugFormulary, PrescriptionItem } from '@/types';

const prescriptionItemSchema = z.object({
  drugId: z.string().min(1, 'Drug is required'),
  dosage: z.string().min(1, 'Dosage is required'),
  frequency: z.enum(['1+0+1', '1+1+1', '0+0+1', '1+0+0', '0+1+0', 'AS_DIRECTED']),
  duration: z.number().min(1).max(365),
  durationUnit: z.enum(['DAYS', 'WEEKS', 'MONTHS']),
  instructions: z.string().optional(),
  instructionsBn: z.string().optional(),
});

const prescriptionSchema = z.object({
  diagnosisId: z.string().min(1, 'Diagnosis is required'),
  items: z.array(prescriptionItemSchema).min(1, 'At least one medication required'),
  smsNotify: z.boolean().default(false),
  smsTemplateId: z.string().optional(),
});

type PrescriptionFormData = z.infer<typeof prescriptionSchema>;

interface RapidRxFormProps {
  patientId: string;
  referralId?: string;
  onSubmit: (data: PrescriptionFormData) => Promise<void>;
  isSubmitting: boolean;
  diagnoses: { id: string; name: string; icd10Code: string }[];
  smsTemplates: { id: string; type: string }[];
}

export function RapidRxForm({ patientId, referralId, onSubmit, isSubmitting, diagnoses, smsTemplates }: RapidRxFormProps) {
  const { data: formulary } = useFormulary();
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<PrescriptionFormData>({
    resolver: zodResolver(prescriptionSchema),
    defaultValues: {
      items: [{ drugId: '', dosage: '', frequency: '1+0+1', duration: 7, durationUnit: 'DAYS' }],
      smsNotify: false,
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'items' });

  const filteredDrugs = formulary?.filter((drug) =>
    drug.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    drug.genericName.toLowerCase().includes(searchQuery.toLowerCase())
  ) || [];

  const handleFormSubmit = async (data: PrescriptionFormData) => {
    setError(null);
    try {
      await onSubmit(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create prescription');
    }
  };

  const getDrug = (drugId: string) => formulary?.find((d) => d.id === drugId);

  return (
    <Card className="w-full max-w-4xl mx-auto">
      <CardHeader>
        <CardTitle className="text-2xl">Rapid Prescription Composer</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-6" noValidate>
          {error && (
            <div className="p-3 bg-news2-red/10 border border-news2-red/30 rounded-lg text-news2-red text-sm" role="alert">
              {error}
            </div>
          )}

          <Select
            label="Diagnosis"
            options={diagnoses.map((d) => ({ value: d.id, label: `${d.icd10Code} - ${d.name}` }))}
            placeholder="Select diagnosis"
            error={errors.diagnosisId?.message}
            {...register('diagnosisId')}
            disabled={isSubmitting}
          />

          <div className="border-t border-slate-700 pt-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-medium text-white">Medications</h3>
              <Button type="button" variant="outline" size="sm" onClick={() => append({ drugId: '', dosage: '', frequency: '1+0+1', duration: 7, durationUnit: 'DAYS' })} disabled={isSubmitting}>
                + Add Medication
              </Button>
            </div>

            <div className="space-y-4" role="list">
              {fields.map((field, index) => {
                const drug = getDrug(watch(`items.${index}.drugId`));
                const itemErrors = errors.items?.[index];
                return (
                  <div key={field.id} className="bg-slate-800/50 border border-slate-700 rounded-lg p-4" role="listitem">
                    <div className="flex items-start gap-4">
                      <div className="flex-1 min-w-0">
                        <label className="block text-sm font-medium text-slate-300 mb-1">Drug</label>
                        <div className="relative">
                          <Input
                            placeholder="Search formulary..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="pr-10"
                          />
                          <div className="absolute right-2 top-full mt-1 w-full max-h-40 overflow-y-auto bg-slate-800 border border-slate-700 rounded-lg z-10">
                            {filteredDrugs.map((d) => (
                              <button
                                key={d.id}
                                type="button"
                                onClick={() => { setValue(`items.${index}.drugId`, d.id); setSearchQuery(''); }}
                                className="w-full px-3 py-2 text-left hover:bg-slate-700 flex items-center gap-2"
                              >
                                <span className="font-medium text-white">{d.name}</span>
                                <span className="text-slate-400 text-sm">({d.genericName} {d.strength} {d.form})</span>
                              </button>
                            ))}
                          </div>
                        </div>
                        {itemErrors?.drugId && (
                          <p className="mt-1 text-sm text-news2-red">{itemErrors?.drugId.message}</p>
                        )}
                      </div>

                      {drug && (
                        <div className="flex flex-col gap-3 w-48">
                          <div>
                            <label className="block text-sm font-medium text-slate-300 mb-1">Dosage</label>
                            <Input
                              placeholder="e.g., 500mg"
                              {...register(`items.${index}.dosage`)}
                              error={errors.items?.[index]?.dosage?.message}
                              disabled={isSubmitting}
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-slate-300 mb-1">Frequency</label>
                            <Select
                              options={[
                                { value: '1+0+1', label: '1+0+1' },
                                { value: '1+1+1', label: '1+1+1' },
                                { value: '0+0+1', label: '0+0+1' },
                                { value: '1+0+0', label: '1+0+0' },
                                { value: '0+1+0', label: '0+1+0' },
                                { value: 'AS_DIRECTED', label: 'As Directed' },
                              ]}
                              placeholder="Frequency"
                              {...register(`items.${index}.frequency`)}
                              error={errors.items?.[index]?.frequency?.message}
                              disabled={isSubmitting}
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-sm font-medium text-slate-300 mb-1">Duration</label>
                              <Input
                                type="number"
                                min="1"
                                max="365"
                                {...register(`items.${index}.duration`, { valueAsNumber: true })}
                                error={errors.items?.[index]?.duration?.message}
                                disabled={isSubmitting}
                              />
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-slate-300 mb-1">Unit</label>
                              <Select
                                options={[
                                  { value: 'DAYS', label: 'Days' },
                                  { value: 'WEEKS', label: 'Weeks' },
                                  { value: 'MONTHS', label: 'Months' },
                                ]}
                                placeholder="Unit"
                                {...register(`items.${index}.durationUnit`)}
                                error={errors.items?.[index]?.durationUnit?.message}
                                disabled={isSubmitting}
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => remove(index)}
                        className="text-news2-red hover:text-news2-red"
                        disabled={isSubmitting || fields.length === 1}
                        aria-label="Remove medication"
                      >
                        ✕
                      </Button>
                    </div>

                    {drug && (
                      <div className="mt-3 p-3 bg-slate-900/50 rounded-lg">
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <Badge variant="outline">{drug.category}</Badge>
                          <Badge variant="outline">{drug.bnfCode}</Badge>
                          <span>{drug.genericName} {drug.strength} {drug.form}</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-700 pt-6">
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  {...register('smsNotify')}
                  className="h-4 w-4 rounded border-slate-600 text-deep-teal focus:ring-deep-teal"
                />
                <span className="text-sm text-slate-300">Send RX_READY SMS to patient</span>
              </label>
              {watch('smsNotify') && (
                <Select
                  label="SMS Template"
                  options={smsTemplates.map((t) => ({ value: t.id, label: `${t.type} (${t.id})` }))}
                  placeholder="Select template"
                  {...register('smsTemplateId')}
                  disabled={isSubmitting}
                />
              )}
            </div>
          </div>

          <div className="flex gap-3 pt-4 border-t border-slate-700">
            <Button type="button" variant="outline" onClick={() => window.history.back()} className="flex-1" disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="flex-1" disabled={isSubmitting}>
              {isSubmitting ? 'Creating...' : 'Issue Prescription'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}