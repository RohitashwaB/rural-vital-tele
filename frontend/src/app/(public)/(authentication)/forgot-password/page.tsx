'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AuthLayout } from '@/components/layouts/public';
import { Logo } from '@/asset/svg/Logo';

const forgotPasswordSchema = z.object({
  email: z.string().email('Invalid email address'),
});

type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;

export default function ForgotPasswordPage() {
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormData>({
    resolver: zodResolver(forgotPasswordSchema),
  });

  const onSubmit = () => {
    setError(null);
    // No self-service reset endpoint is exposed by the backend (auth: login/refresh/logout only).
    // Direct the user to their facility administrator instead of faking a successful send.
    setSubmitted(true);
  };

  if (submitted) {
    return (
      <AuthLayout>
        <Card className="w-full max-w-md mx-auto">
          <CardHeader className="text-center">
            <Logo className="h-12 w-12 mx-auto mb-4 text-news2-green" />
            <CardTitle className="text-2xl">Contact Your Administrator</CardTitle>
            <p className="text-slate-400 mt-2">
              Self-service password reset is not available. Please contact your facility
              administrator to have your credentials reissued.
            </p>
          </CardHeader>
          <CardContent>
            <Button variant="outline" className="w-full" onClick={() => window.location.href = '/login'}>
              Back to Sign In
            </Button>
          </CardContent>
        </Card>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <Card className="w-full max-w-md mx-auto">
        <CardHeader className="text-center">
          <Logo className="h-12 w-12 mx-auto mb-4" />
          <CardTitle className="text-2xl">Forgot Password</CardTitle>
          <p className="text-slate-400 mt-2">Enter your email to receive a reset link</p>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} className="space-y-4" noValidate>
            {error && (
              <div className="p-3 bg-news2-red/10 border border-news2-red/30 rounded-lg text-news2-red text-sm" role="alert">
                {error}
              </div>
            )}

            <Input
              label="Email"
              type="email"
              placeholder="user@clinic.gov.bd"
              error={errors.email?.message}
              {...register('email')}
              autoComplete="email"
              disabled={isSubmitting}
            />

            <Button type="submit" className="w-full" variant="primary" size="lg" disabled={isSubmitting}>
              {isSubmitting ? 'Sending...' : 'Send Reset Link'}
            </Button>
          </form>

          <div className="mt-6 text-center">
            <Button variant="ghost" onClick={() => window.location.href = '/login'}>
              Back to Sign In
            </Button>
          </div>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}