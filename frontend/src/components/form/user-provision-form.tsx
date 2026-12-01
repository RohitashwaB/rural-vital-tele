'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { UserProvisionData } from '@/types';

const userProvisionSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().min(2, 'Name must be at least 2 characters'),
  role: z.enum(['DOCTOR', 'CAREGIVER', 'PATIENT']),
  facilityId: z.string().min(1, 'Facility is required'),
  bmdcRegNo: z.string().optional(),
  phone: z.string().optional(),
}).refine((data) => data.role !== 'DOCTOR' || (data.bmdcRegNo && data.bmdcRegNo.length >= 6), {
  message: 'BMDC registration number is required for doctors (min 6 characters)',
  path: ['bmdcRegNo'],
});

type UserProvisionFormData = z.infer<typeof userProvisionSchema>;

interface UserProvisionFormProps {
  onSubmit: (data: UserProvisionFormData) => Promise<void>;
  isSubmitting: boolean;
  facilities: { id: string; name: string }[];
  initialData?: Partial<UserProvisionFormData>;
}

export function UserProvisionForm({ onSubmit, isSubmitting, facilities, initialData }: UserProvisionFormProps) {
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<UserProvisionFormData>({
    resolver: zodResolver(userProvisionSchema),
    defaultValues: initialData,
  });

  const role = watch('role');

  const handleFormSubmit = async (data: UserProvisionFormData) => {
    setError(null);
    try {
      await onSubmit(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create user');
    }
  };

  return (
    <Card className="w-full max-w-2xl mx-auto">
      <CardHeader>
        <CardTitle className="text-2xl">Provision New User</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-4" noValidate>
          {error && (
            <div className="p-3 bg-news2-red/10 border border-news2-red/30 rounded-lg text-news2-red text-sm" role="alert">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Full Name"
              placeholder="Dr. John Doe"
              error={errors.name?.message}
              {...register('name')}
              disabled={isSubmitting}
            />

            <Input
              label="Email"
              type="email"
              placeholder="user@clinic.gov.bd"
              error={errors.email?.message}
              {...register('email')}
              disabled={isSubmitting}
            />
          </div>

          <Input
            label="Password"
            type="password"
            placeholder="••••••••"
            error={errors.password?.message}
            {...register('password')}
            disabled={isSubmitting}
          />

          <Select
            label="Role"
            options={[
              { value: 'DOCTOR', label: 'Doctor (Requires BMDC Reg. No.)' },
              { value: 'CAREGIVER', label: 'Caregiver / CHW' },
              { value: 'PATIENT', label: 'Patient' },
            ]}
            placeholder="Select role"
            error={errors.role?.message}
            {...register('role')}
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

          {role === 'DOCTOR' && (
            <Input
              label="BMDC Registration Number"
              placeholder="BMDC-12345"
              error={errors.bmdcRegNo?.message}
              {...register('bmdcRegNo')}
              disabled={isSubmitting}
            />
          )}

          <Input
            label="Phone (Optional)"
            type="tel"
            placeholder="+8801XXXXXXXXX"
            error={errors.phone?.message}
            {...register('phone')}
            disabled={isSubmitting}
          />

          <div className="flex gap-3 pt-4">
            <Button type="button" variant="outline" onClick={() => window.history.back()} className="flex-1" disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="flex-1" disabled={isSubmitting}>
              {isSubmitting ? 'Creating...' : 'Create User'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}