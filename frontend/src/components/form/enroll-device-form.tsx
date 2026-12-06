'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Input, Textarea, Select } from '@/components/ui/field';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { DeviceEnrollData, Facility } from '@/types';

const deviceEnrollSchema = z.object({
  hardwareSerial: z.string().min(1, 'Hardware serial is required'),
  firmwareVersion: z.string().min(1, 'Firmware version is required'),
  publicKeyPem: z.string().min(100, 'Public key (PEM) is required'),
  facilityId: z.string().min(1, 'Facility is required'),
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
      await onSubmit(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid public key');
    }
  };

  return (
    <Card className="w-full max-w-2xl mx-auto">
      <CardHeader>
        <CardTitle className="text-2xl">Enroll ESP32 Device</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void handleSubmit(handleFormSubmit)(e)} className="space-y-4" noValidate>
          {error && (
            <div className="p-3 bg-news2-red/10 border border-news2-red/30 rounded-lg text-news2-red text-sm" role="alert">
              {error}
            </div>
          )}

          <Input
            label="Hardware Serial"
            placeholder="ESP32-RVT-XXXX"
            error={errors.hardwareSerial?.message}
            {...register('hardwareSerial')}
            disabled={isSubmitting}
          />

          <Input
            label="Firmware Version"
            placeholder="v2.4.1"
            error={errors.firmwareVersion?.message}
            {...register('firmwareVersion')}
            disabled={isSubmitting}
          />

          <Textarea
            label="Public Key (SPKI PEM)"
            placeholder="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
            error={errors.publicKeyPem?.message}
            {...register('publicKeyPem')}
            rows={6}
            disabled={isSubmitting}
          />

          <Select
            label="Facility"
            options={facilities.map((f) => ({ value: f.facilityId, label: f.name }))}
            placeholder="Select facility"
            error={errors.facilityId?.message}
            {...register('facilityId')}
            disabled={isSubmitting}
          />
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