'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useFacilitiesQuery } from '@/hooks/admin.hooks';
import type { UserProvisionData } from '@/types';

const phoneE164Regex = /^\+[1-9]\d{7,14}$/;

const userProvisionSchema = z
  .object({
    role: z.enum(['DOCTOR', 'CAREGIVER', 'PATIENT']),
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters'),
    username: z
      .string()
      .trim()
      .min(3, 'Username must be 3–64 characters')
      .max(64, 'Username must be 3–64 characters')
      .regex(/^[a-zA-Z0-9._-]+$/, 'Username may contain letters, digits, dot, underscore, hyphen'),
    phoneE164: z.string().trim().regex(phoneE164Regex, 'Phone must be valid E.164 (e.g. +8801XXXXXXXXX)'),
    email: z.union([z.literal(''), z.string().trim().email('Invalid email address')]).optional(),
    facilityId: z.string().optional(),
    bmdcRegNo: z.string().optional(),
    password: z
      .string()
      .min(10, 'Password must be at least 10 characters')
      .regex(/[A-Za-z]/, 'Password must contain at least one letter')
      .regex(/\d/, 'Password must contain at least one digit'),
  })
  .superRefine((data, ctx) => {
    if (data.role !== 'PATIENT' && !data.facilityId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['facilityId'],
        message: 'Assigned facility is required for staff roles',
      });
    }
    if (data.role === 'DOCTOR' && (!data.bmdcRegNo || data.bmdcRegNo.trim().length < 4)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bmdcRegNo'],
        message: 'BMDC registration number (4–64 chars) is required for doctors',
      });
    }
  });

type UserProvisionFormData = z.infer<typeof userProvisionSchema>;

interface UserProvisionFormProps {
  onSubmit: (data: UserProvisionData) => Promise<void>;
  isSubmitting: boolean;
}

export function UserProvisionForm({ onSubmit, isSubmitting }: UserProvisionFormProps) {
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [success, setSuccess] = useState(false);
  const { data: facilitiesData } = useFacilitiesQuery({ limit: 200 });
  const facilities = facilitiesData ?? [];

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm<UserProvisionFormData>({
    resolver: zodResolver(userProvisionSchema),
    defaultValues: { role: 'DOCTOR', email: '' },
  });

  const role = watch('role');

  const handleFormSubmit = async (data: UserProvisionFormData) => {
    setError(null);
    setFieldErrors({});
    setSuccess(false);
    try {
      await onSubmit({
        role: data.role,
        fullName: data.fullName,
        username: data.username,
        phoneE164: data.phoneE164,
        email: data.email ? data.email : undefined,
        facilityId: data.role !== 'PATIENT' ? data.facilityId : undefined,
        bmdcRegNo: data.role === 'DOCTOR' ? data.bmdcRegNo : undefined,
        password: data.password,
      });
      reset({ role: data.role, email: '' });
      setSuccess(true);
    } catch (e) {
      const err = e as { message?: string; details?: unknown };
      const rawDetails = err?.details;
      if (Array.isArray(rawDetails) && rawDetails.length > 0) {
        const isIssueObjects = rawDetails.every(
          (d): d is { path?: string; message?: string } =>
            typeof d === 'object' && d !== null && ('path' in d || 'message' in d)
        );
        if (isIssueObjects) {
          const entries = Object.fromEntries(
            rawDetails.map((d) => [String(d.path ?? 'field'), String(d.message ?? '')])
          ) as Record<string, string>;
          setFieldErrors(entries);
          setError(err?.message ?? 'Validation failed');
        } else {
          const fields = rawDetails.filter((d): d is string => typeof d === 'string' && d.trim().length > 0);
          setFieldErrors({});
          const baseMsg = err?.message ?? 'Failed to create user';
          setError(fields.length > 0 ? `${baseMsg} (${fields.join(', ')})` : baseMsg);
        }
      } else {
        setFieldErrors({});
        setError(err?.message ?? 'Failed to create user');
      }
    }
  };

  const inputClass =
    'min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container';

  return (
    <form id="provision-form" onSubmit={(e) => void handleSubmit(handleFormSubmit)(e)} className="flex flex-col gap-gutter-md" noValidate>
      {error && (
        <div className="bg-danger-container border border-danger rounded p-gutter-md font-label text-label-lg text-on-danger-container" role="alert">
          <div>{error}</div>
          {Object.keys(fieldErrors).length > 0 && (
            <ul className="list-disc pl-4 mt-gutter-sm space-y-gutter-xs text-on-danger-container">
              {Object.entries(fieldErrors).map(([field, message]) => (
                <li key={field} className="font-label text-label-md text-on-danger-container">
                  {field}: {message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <label className="flex flex-col gap-gutter-xs">
        <span className="font-label text-label-md text-on-surface-variant">Role</span>
        <select id="prov-role" className={inputClass} {...register('role')} disabled={isSubmitting}>
          <option value="DOCTOR">DOCTOR (Requires BMDC &amp; Facility)</option>
          <option value="CAREGIVER">CAREGIVER (Requires Facility)</option>
          <option value="PATIENT">PATIENT</option>
        </select>
      </label>

      <label className="flex flex-col gap-gutter-xs">
        <span className="font-label text-label-md text-on-surface-variant">Full Name</span>
        <input type="text" placeholder="e.g. Dr. Mahmudul Hasan" className={inputClass} {...register('fullName')} disabled={isSubmitting} />
        {errors.fullName && <span className="font-label text-label-md text-danger">{errors.fullName.message}</span>}
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
        <label className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md text-on-surface-variant">Username</span>
          <input type="text" placeholder="3–64 chars" className={inputClass} {...register('username')} disabled={isSubmitting} autoComplete="off" />
          {errors.username && <span className="font-label text-label-md text-danger">{errors.username.message}</span>}
        </label>
        <label className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md text-on-surface-variant">Phone (E.164)</span>
          <input type="text" placeholder="+8801XXXXXXXXX" className="font-mono text-mono-sm min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded focus:border-primary focus:ring-2 focus:ring-primary-container" {...register('phoneE164')} disabled={isSubmitting} autoComplete="off" />
          {errors.phoneE164 && <span className="font-label text-label-md text-danger">{errors.phoneE164.message}</span>}
        </label>
      </div>

      <label className="flex flex-col gap-gutter-xs">
        <span className="font-label text-label-md text-on-surface-variant">Email (optional)</span>
        <input type="email" placeholder="user@clinic.gov.bd" className={inputClass} {...register('email')} disabled={isSubmitting} autoComplete="off" />
        {errors.email && <span className="font-label text-label-md text-danger">{errors.email.message}</span>}
      </label>

      {role !== 'PATIENT' && (
        <label id="facility-field" className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md text-on-surface-variant">Assigned Facility</span>
          <select className={inputClass} {...register('facilityId')} disabled={isSubmitting}>
            <option value="">Select facility…</option>
            {facilities.map((facility) => (
              <option key={facility.facilityId} value={facility.facilityId}>
                {facility.name}
              </option>
            ))}
          </select>
          {errors.facilityId && <span className="font-label text-label-md text-danger">{errors.facilityId.message}</span>}
        </label>
      )}

      {role === 'DOCTOR' && (
        <label id="bmdc-field" className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md text-on-surface-variant">BMDC Registration Number</span>
          <input type="text" placeholder="e.g. A-52910" className="font-mono text-mono-sm min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded focus:border-primary focus:ring-2 focus:ring-primary-container" {...register('bmdcRegNo')} disabled={isSubmitting} />
          {errors.bmdcRegNo && <span className="font-label text-label-md text-danger">{errors.bmdcRegNo.message}</span>}
        </label>
      )}

      <label className="flex flex-col gap-gutter-xs">
        <span className="font-label text-label-md text-on-surface-variant">Password (≥10 chars, letter + digit)</span>
        <input type="password" placeholder="••••••••••" className={inputClass} {...register('password')} disabled={isSubmitting} autoComplete="new-password" />
        {errors.password && <span className="font-label text-label-md text-danger">{errors.password.message}</span>}
      </label>

      {success && (
        <div id="prov-feedback" className="bg-primary-container border border-primary rounded p-gutter-md flex items-center gap-gutter-sm">
          <span className="material-symbols-outlined text-title-md text-on-primary-container" aria-hidden="true">person_add</span>
          <span className="font-label text-label-lg text-on-primary-container">Account created and synced to facility roster.</span>
        </div>
      )}

      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full inline-flex items-center justify-center min-h-14 px-gutter-lg bg-primary text-on-primary rounded font-label text-label-lg hover:bg-secondary disabled:opacity-50 disabled:pointer-events-none"
      >
        {isSubmitting ? 'Creating…' : 'Create Account'}
      </button>
    </form>
  );
}