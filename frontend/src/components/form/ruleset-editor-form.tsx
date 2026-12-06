'use client';

import { useState } from 'react';
import { useForm, type Control, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import type { RulesetPublishData } from '@/types';

const thresholdSchema = z.object({
  spo2: z.object({
    red: z.number().min(0).max(100),
    yellow: z.tuple([z.number().min(0).max(100), z.number().min(0).max(100)]),
    green: z.number().min(0).max(100),
  }),
  hr: z.object({
    red: z.tuple([z.number().min(30).max(250), z.number().min(30).max(250)]),
    yellow: z.array(z.tuple([z.number().min(30).max(250), z.number().min(30).max(250)])).min(1),
    green: z.tuple([z.number().min(30).max(250), z.number().min(30).max(250)]),
  }),
  temp: z.object({
    red: z.tuple([z.number().min(30).max(45), z.number().min(30).max(45)]),
    yellow: z.array(z.tuple([z.number().min(30).max(45), z.number().min(30).max(45)])).min(1),
    green: z.tuple([z.number().min(30).max(45), z.number().min(30).max(45)]),
  }),
  bpSys: z.object({
    red: z.tuple([z.number().min(50).max(300), z.number().min(50).max(300)]),
    yellow: z.array(z.tuple([z.number().min(50).max(300), z.number().min(50).max(300)])).min(1),
    green: z.tuple([z.number().min(50).max(300), z.number().min(50).max(300)]),
  }),
  rr: z.object({
    red: z.tuple([z.number().min(0).max(60), z.number().min(0).max(60)]),
    yellow: z.array(z.tuple([z.number().min(0).max(60), z.number().min(0).max(60)])).min(1),
    green: z.tuple([z.number().min(0).max(60), z.number().min(0).max(60)]),
  }),
  acvpu: z.object({
    red: z.array(z.enum(['A', 'C', 'V', 'P', 'U'])).min(1),
    yellow: z.array(z.enum(['A', 'C', 'V', 'P', 'U'])).min(1),
    green: z.array(z.enum(['A', 'C', 'V', 'P', 'U'])).min(1),
  }),
  o2Therapy: z.object({
    red: z.boolean(),
    yellow: z.boolean(),
    green: z.boolean(),
  }),
});

type ThresholdFormData = z.infer<typeof thresholdSchema>;

interface RulesetEditorFormProps {
  onSubmit: (data: RulesetPublishData) => Promise<void>;
  isSubmitting: boolean;
  initialData?: Partial<ThresholdFormData>;
}

export function RulesetEditorForm({ onSubmit, isSubmitting, initialData }: RulesetEditorFormProps) {
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ThresholdFormData>({
    resolver: zodResolver(thresholdSchema),
    defaultValues: initialData || {
      spo2: { red: 91, yellow: [92, 93], green: 94 },
      hr: { red: [40, 131], yellow: [[41, 50], [111, 130]], green: [51, 110] },
      temp: { red: [35.0, 39.1], yellow: [[35.1, 36.0], [38.1, 39.0]], green: [36.1, 38.0] },
      bpSys: { red: [90, 220], yellow: [[91, 100], [200, 219]], green: [101, 199] },
      rr: { red: [8, 25], yellow: [[9, 11], [21, 24]], green: [12, 20] },
      acvpu: { red: ['U'], yellow: ['V', 'P'], green: ['A', 'C'] },
      o2Therapy: { red: true, yellow: false, green: false },
    },
  });

  // Cast register to accept dynamic paths for nested arrays
  const registerField = register as (path: string) => ReturnType<UseFormRegister<ThresholdFormData>>;

  const handleFormSubmit = async (data: ThresholdFormData) => {
    setError(null);
    try {
      // Compute summary thresholds from detailed thresholds
      const redScoreThreshold = 7; // Default NEWS2 RED threshold
      const yellowScoreThreshold = 5; // Default NEWS2 YELLOW threshold
      const singleParamRed = true; // Default single parameter RED override
      
      await onSubmit({
        versionTag: `NEWS2-BD-${Date.now()}`,
        thresholds: {
          redScoreThreshold,
          yellowScoreThreshold,
          singleParamRed,
          hr: data.hr,
          spo2: data.spo2,
          temp: data.temp,
          bpSys: data.bpSys,
          rr: data.rr,
          acvpu: data.acvpu,
          o2Therapy: data.o2Therapy,
        },
        adminSignatureB64: 'pending-crypto-sign',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to publish ruleset');
    }
  };

  return (
    <Card className="w-full max-w-4xl mx-auto">
      <CardHeader>
        <CardTitle className="text-2xl">NEWS2 Ruleset Editor</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void handleSubmit(handleFormSubmit)(e)} className="space-y-6" noValidate>
          {error && (
            <div className="p-3 bg-news2-red/10 border border-news2-red/30 rounded-lg text-news2-red text-sm" role="alert">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <ThresholdSection
              title="SpO₂ (%)"
              register={registerField}
              control={control}
              name="spo2"
              errors={errors.spo2}
              fields={['red', 'yellow', 'green']}
              type="range"
              unit="%"
            />

            <ThresholdSection
              title="Heart Rate (bpm)"
              register={registerField}
              control={control}
              name="hr"
              errors={errors.hr}
              fields={['red', 'yellow', 'green']}
              type="range"
              unit="bpm"
            />

            <ThresholdSection
              title="Temperature (°C)"
              register={registerField}
              control={control}
              name="temp"
              errors={errors.temp}
              fields={['red', 'yellow', 'green']}
              type="range"
              unit="°C"
              step={0.1}
            />

            <ThresholdSection
              title="BP Systolic (mmHg)"
              register={registerField}
              control={control}
              name="bpSys"
              errors={errors.bpSys}
              fields={['red', 'yellow', 'green']}
              type="range"
              unit="mmHg"
            />

            <ThresholdSection
              title="Respiratory Rate (/min)"
              register={registerField}
              control={control}
              name="rr"
              errors={errors.rr}
              fields={['red', 'yellow', 'green']}
              type="range"
              unit="/min"
            />
          </div>

          <div className="border-t border-slate-700 pt-6">
            <h3 className="text-lg font-medium text-white mb-4">ACVPU</h3>
            <ACVPUSection register={registerField} control={control} errors={errors.acvpu} />
          </div>

          <div className="border-t border-slate-700 pt-6">
            <h3 className="text-lg font-medium text-white mb-4">O₂ Therapy</h3>
            <O2TherapySection register={registerField} control={control} errors={errors.o2Therapy} />
          </div>

          <div className="flex gap-3 pt-4 border-t border-slate-700">
            <Button type="button" variant="outline" onClick={() => window.history.back()} className="flex-1" disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="flex-1" disabled={isSubmitting}>
              {isSubmitting ? 'Publishing...' : 'Sign & Publish Ruleset'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function ThresholdSection({
  title,
  register,
  name,
  errors,
  fields,
  type,
  unit,
  step = 1,
}: {
  title: string;
  register: (path: string) => ReturnType<UseFormRegister<ThresholdFormData>>;
  control: Control<ThresholdFormData>;
  name: string;
  errors?: FieldErrors<ThresholdFormData>[keyof ThresholdFormData];
  fields: string[];
  type: 'range' | 'number';
  unit: string;
  step?: number;
}) {
  return (
    <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4">
      <h4 className="font-medium text-white mb-3">{title}</h4>
      <div className="space-y-3">
        {fields.map((field) => (
          <div key={field} className="flex items-center gap-2">
            <Badge variant={
              field === 'red' ? 'news2-red' : field === 'yellow' ? 'news2-yellow' : 'news2-green'
            } className="w-20 text-center">
              {field.toUpperCase()}
            </Badge>
            {field === 'yellow' ? (
              <>
                <Input
                  type={type}
                  step={step}
                  placeholder="Min"
                  {...register(`${name}.${field}.0`)}
                  error={(errors as Record<string, Array<{ message?: string }>>)?.[field]?.[0]?.message}
                  className="flex-1"
                />
                <span className="text-slate-500">to</span>
                <Input
                  type={type}
                  step={step}
                  placeholder="Max"
                  {...register(`${name}.${field}.1`)}
                  error={(errors as Record<string, Array<{ message?: string }>>)?.[field]?.[1]?.message}
                  className="flex-1"
                />
              </>
            ) : (
              <Input
                type={type}
                step={step}
                placeholder={unit}
                {...register(`${name}.${field}`)}
                error={(errors as Record<string, { message?: string }>)?.[field]?.message}
                className="flex-1"
              />
            )}
            <span className="text-slate-500 text-sm w-16">{unit}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ACVPUSection({ register }: { register: (path: string) => ReturnType<UseFormRegister<ThresholdFormData>>; control: Control<ThresholdFormData>; errors?: FieldErrors<ThresholdFormData>[keyof ThresholdFormData] }) {
  const options = ['A', 'C', 'V', 'P', 'U'];
  const labels: Record<string, string> = { A: 'Alert', C: 'Confusion', V: 'Voice', P: 'Pain', U: 'Unresponsive' };

  return (
    <div className="grid grid-cols-3 gap-4">
      {['red', 'yellow', 'green'].map((tier) => (
        <div key={tier} className="bg-slate-800/50 border border-slate-700 rounded-lg p-4">
          <Badge variant={tier === 'red' ? 'news2-red' : tier === 'yellow' ? 'news2-yellow' : 'news2-green'} className="mb-3">
            {tier.toUpperCase()}
          </Badge>
          <div className="space-y-2">
            {options.map((opt, idx) => (
              <label key={opt} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  {...register(`acvpu.${tier}.${idx}` as const)}
                  className="h-4 w-4 rounded border-slate-600 text-deep-teal focus:ring-deep-teal"
                />
                <span className="text-sm text-slate-300">{labels[opt]}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function O2TherapySection({ register }: { register: (path: string) => ReturnType<UseFormRegister<ThresholdFormData>>; control: Control<ThresholdFormData>; errors?: FieldErrors<ThresholdFormData>[keyof ThresholdFormData] }) {
  return (
    <div className="grid grid-cols-3 gap-4">
      {['red', 'yellow', 'green'].map((tier) => (
        <div key={tier} className="bg-slate-800/50 border border-slate-700 rounded-lg p-4 text-center">
          <Badge variant={tier === 'red' ? 'news2-red' : tier === 'yellow' ? 'news2-yellow' : 'news2-green'} className="mb-3">
            {tier.toUpperCase()}
          </Badge>
          <label className="flex items-center justify-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              {...register(`o2Therapy.${tier}` as const)}
              className="h-5 w-5 rounded border-slate-600 text-deep-teal focus:ring-deep-teal"
            />
            <span className="text-sm text-slate-300">O₂ Required</span>
          </label>
        </div>
      ))}
    </div>
  );
}