'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { authApi, type LoginRequest } from '@/lib/apiClient';
import { useLogin } from '@/hooks/auth.hooks';
import { cn } from '@/lib/utils';

const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type LoginFormData = z.infer<typeof loginSchema>;

export function LoginForm() {
  const [error, setError] = useState<string | null>(null);
  const loginMutation = useLogin();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (data: LoginFormData) => {
    setError(null);
    try {
      await loginMutation.mutateAsync(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Login failed. Please check your credentials.');
    }
  };

  return (
    <Card className="w-full max-w-md mx-auto mt-20">
      <CardHeader className="text-center">
        <CardTitle className="text-2xl">Sign In</CardTitle>
        <p className="text-slate-400 mt-2">Rural Vitals Triage System</p>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {error && (
            <div className="p-3 bg-news2-red/10 border border-news2-red/30 rounded-lg text-news2-red text-sm" role="alert">
              {error}
            </div>
          )}

          <Input
            label="Email"
            type="email"
            placeholder="doctor@clinic.gov.bd"
            error={errors.email?.message}
            {...register('email')}
            autoComplete="email"
            disabled={isSubmitting}
          />

          <Input
            label="Password"
            type="password"
            placeholder="••••••••"
            error={errors.password?.message}
            {...register('password')}
            autoComplete="current-password"
            disabled={isSubmitting}
          />

          <Button type="submit" className="w-full" variant="primary" size="lg" disabled={isSubmitting}>
            {isSubmitting ? 'Signing in...' : 'Sign In'}
          </Button>
        </form>

        <div className="mt-6 text-center text-sm text-slate-500">
          <p>Demo credentials:</p>
          <p className="font-mono text-xs mt-1">admin@rural-vitals.test / demo1234</p>
          <p className="font-mono text-xs">doctor@rural-vitals.test / demo1234</p>
        </div>
      </CardContent>
    </Card>
  );
}