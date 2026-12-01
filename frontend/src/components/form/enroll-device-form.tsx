'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input, Textarea, Select } from '@/components/ui/field';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { DeviceEnrollData, Facility } from '@/types';

const deviceEnrollSchema = z.object({
  kid: z.string().min(1, 'Key ID is required'),
  publicKey: z.string().min(100, 'Public key (JWK) is required'),
  facilityId: z.string().min(1, 'Facility is required'),
  name: z.string().min(2, 'Device name is required'),
});

type DeviceEnrollFormData = z.infer<typeof deviceEnrollSchema>;

interface EnrollDeviceFormProps {
  onSubmit: (data: DeviceEnrollData) => Promise<void>;
  isSubmitting: boolean;
  facilities: Facility[];
}

export function EnrollDeviceForm({ onSubmit, isSubmitting, facilities }: EnrollDeviceFormProps) {
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<DeviceEnrollFormData>({
    resolver: zodResolver(deviceEnrollSchema),
  });

  const handleFormSubmit = async (data: DeviceEnrollFormData) => {
    setError(null);
    try {
      const publicKey = JSON.parse(data.publicKey);
      await onSubmit({ ...data, publicKey });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid JSON for public key');
    }
  };

  return (
    <Card className="w-full max-w-2xl mx-auto">
      <CardHeader>
        <CardTitle className="text-2xl">Enroll ESP32 Device</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-4" noValidate>
          {error && (
            <div className="p-3 bg-news2-red/10 border border-news2-red/30 rounded-lg text-news2-red text-sm" role="alert">
              {error}
            </div>
          )}

          <Input
            label="Key ID (kid)"
            placeholder="esp32-kit-001"
            error={errors.kid?.message}
            {...register('kid')}
            disabled={isSubmitting}
          />

          <Textarea
            label="Public Key (JWK JSON)"
            placeholder='{"kty":"EC","crv":"P-256","x":"...","y":"...","kid":"esp32-kit-001"}'
            error={errors.publicKey?.message}
            {...register('publicKey')}
            rows={6}
            disabled={isSubmitting}
          />

          <Select
            label="Facility"
            options={facilities.map((f) => ({ value: f.id, label: f.name }))}
            placeholder="Select facility"
            error={errors.facilityId?.message}
            {...register('facilityId')}
            disabled={isSubmitting}
          />

          <Input
            label="Device Name"
            placeholder="Rural Clinic Kit #1"
            error={errors.name?.message}
            {...register('name')}
            disabled={isSubmitting}
          />

          <div className="flex gap-3 pt-4">
            <Button type="button" variant="outline" onClick={() => window.history.back()} className="flex-1" disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="flex-1" disabled={isSubmitting}>
              {isSubmitting ? 'Enrolling...' : 'Enroll Device'}
            </Button>
          </div>
        </form>

        <div className="mt-6 p-4 bg-slate-800/50 border border-slate-700 rounded-lg">
          <h4 className="font-medium text-white mb-2">Instructions</h4>
          <ol className="text-sm text-slate-300 space-y-1 list-decimal list-inside">
            <li>Generate ECDSA P-256 key pair on ESP32</li>
            <li>Export public key in JWK format</li>
            <li>Enter Key ID (kid) matching device firmware</li>
            <li>Paste full JWK JSON including kid field</li>
            <li>Select target facility for this device</li>
          </ol>
        </div>
      </CardContent>
    </Card>
  );
}