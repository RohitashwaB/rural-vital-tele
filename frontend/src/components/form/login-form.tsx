'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useLogin } from '@/hooks/auth.hooks';
import { useFacilitiesQuery } from '@/hooks/admin.hooks';

const loginSchema = z.object({
  identifier: z.string().min(3, 'Identifier must be at least 3 characters'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  facilityId: z.string().min(1, 'Please select a facility'),
});

type LoginFormData = z.infer<typeof loginSchema>;

const FALLBACK_FACILITIES = [
  { id: 'uhc-04', name: 'Char Rajibpur UHC — Emergency Bay 02' },
  { id: 'dh-01', name: 'Kurigram District Hospital — Triage Ward A' },
  { id: 'uhc-09', name: 'Rowmari UHC — Acute Care Unit' },
];

function getSafeRedirect(): string | null {
  if (typeof window === 'undefined') return null;
  const target = new URLSearchParams(window.location.search).get('redirect');
  if (!target) return null;
  // Only allow same-origin absolute paths; reject protocol-relative and /login.
  if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/login')) {
    return null;
  }
  return target;
}

export function LoginForm() {
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const loginMutation = useLogin();
  const router = useRouter();
  const facilitiesQuery = useFacilitiesQuery({ limit: 100 });

  const facilities =
    facilitiesQuery.data?.map((f) => ({ id: f.facilityId, name: f.name })) ??
    FALLBACK_FACILITIES;

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      facilityId: FALLBACK_FACILITIES[0]?.id ?? '',
    },
  });

  const onSubmit = async (data: LoginFormData) => {
    setError(null);
    setIsLoading(true);
    try {
      const response = await loginMutation.mutateAsync({
        identifier: data.identifier,
        password: data.password,
      });

      // Cookies (rv_access_token, rv_refresh_token, rv_user) are persisted by
      // authApi.login. Mirror to localStorage for the offline shell.
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('rv_user', JSON.stringify(response.user));
        window.localStorage.setItem('rv_access_token', response.accessToken);
      }

      const roleRoute =
        response.user.role === 'ADMIN'
          ? '/admin'
          : response.user.role === 'DOCTOR'
          ? '/doctor'
          : '/unauthorized';
      const target = getSafeRedirect() ?? roleRoute;
      router.push(target);
      router.refresh();
    } catch (e) {
      const resp = (e as { response?: { data?: { message?: string } } }).response;
      setError(
        resp?.data?.message ??
          (e instanceof Error ? e.message : 'Login failed. Please check your credentials.')
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Card variant="outlined" className="w-full max-w-xl border border-outline border-t-8 border-t-primary p-gutter-xl">
      <header className="flex items-center gap-gutter-md mb-gutter-lg">
        <div className="w-12 h-12 rounded bg-primary text-on-primary flex items-center justify-center shrink-0">
          <span className="material-symbols-outlined text-headline-md" aria-hidden="true">local_hospital</span>
        </div>
        <div className="flex flex-col">
          <h1 className="font-headline text-headline-md text-on-surface">RVT Doctor Workstation</h1>
          <span className="font-body text-body-md text-on-surface-variant">Critical Care Referral Triage</span>
        </div>
      </header>

      <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} className="flex flex-col gap-gutter-md" noValidate>
        {error && (
          <div className="p-gutter-md bg-danger-container border border-danger rounded-md text-on-danger-container font-body text-body-md" role="alert">
            {error}
          </div>
        )}

        <label className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md text-on-surface-variant">Hospital / Ward Station</span>
          <select
            {...register('facilityId')}
            className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            disabled={isLoading}
          >
            <option value="" disabled>
              Select a facility…
            </option>
            {facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-md text-on-surface-variant">Doctor ID, Email, or Phone</span>
          <input
            type="text"
            placeholder="BMDC ID or email"
            className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-lg focus:border-primary focus:ring-2 focus:ring-primary-container"
            {...register('identifier')}
            autoComplete="username"
            disabled={isLoading}
          />
          {errors.identifier && (
            <span className="font-body text-body-md text-danger">{errors.identifier.message}</span>
          )}
        </label>

        <div className="flex flex-col gap-gutter-xs">
          <label htmlFor="password-input" className="font-label text-label-md text-on-surface-variant">Password / PIN</label>
          <div className="relative flex items-center">
            <input
              id="password-input"
              type={showPassword ? 'text' : 'password'}
              placeholder="••••••••••••"
              className="w-full min-h-12 pl-gutter-md pr-14 bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-lg focus:border-primary focus:ring-2 focus:ring-primary-container"
              {...register('password')}
              autoComplete="current-password"
              disabled={isLoading}
            />
            {errors.password && (
              <span className="absolute right-14 font-body text-body-md text-danger">{errors.password.message}</span>
            )}
            <button
              type="button"
              id="toggle-pw-btn"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-2 min-h-10 min-w-10 inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface"
              disabled={isLoading}
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">{showPassword ? 'visibility_off' : 'visibility'}</span>
            </button>
          </div>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="xl"
          loading={isLoading}
          className="w-full"
        >
          <span className="text-label-lg">{isLoading ? 'Signing in...' : 'Sign In'}</span>
        </Button>
      </form>
    </Card>
  );
}