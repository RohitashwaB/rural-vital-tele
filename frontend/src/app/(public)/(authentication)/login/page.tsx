'use client';

import { AuthLayout } from '@/components/layouts/public';
import { LoginForm } from '@/components/form/login-form';
import { Logo } from '@/asset/svg/Logo';

export default function LoginPage() {
  return (
    <AuthLayout>
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Logo className="h-16 w-16 mx-auto mb-4" />
          <h1 className="text-3xl font-bold text-white">Rural Vitals</h1>
          <p className="text-slate-400 mt-2">NEWS2 Triage & Cryptographic Referral System</p>
        </div>
        <LoginForm />
      </div>
    </AuthLayout>
  );
}