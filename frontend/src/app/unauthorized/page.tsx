'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AuthLayout } from '@/components/layouts/public';
import { ShieldAlert, LogOut, Smartphone } from 'lucide-react';
import { useCurrentUser, useLogout } from '@/hooks/auth.hooks';
import { useRouter } from 'next/navigation';

const MOBILE_APP_ROLES = new Set(['CAREGIVER', 'PATIENT', 'CHW', 'NURSE']);

export default function UnauthorizedPage() {
  const { user, isLoading, error } = useCurrentUser();
  const logoutMutation = useLogout();
  const router = useRouter();
  const [dismissed, setDismissed] = useState(false);

  const role = user?.role;
  const isMobileAppRole = role ? MOBILE_APP_ROLES.has(role) : false;

  const handleSignOut = () => {
    logoutMutation.mutate();
  };

  // No active session → send to login immediately instead of hanging on loading.
  useEffect(() => {
    if (!isLoading && !user) {
      router.push('/login');
    }
  }, [isLoading, user, router]);

  if (isLoading) {
    return (
      <AuthLayout>
        <Card className="w-full max-w-md mx-auto text-center">
          <CardHeader>
            <CardTitle className="text-2xl">Loading…</CardTitle>
          </CardHeader>
          <CardContent className="py-8">Checking your session.</CardContent>
        </Card>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <Card className="w-full max-w-md mx-auto">
        <CardHeader className="flex flex-col items-center text-center space-y-3">
          <div className="w-16 h-16 mx-auto bg-news2-red/20 rounded-full flex items-center justify-center">
            <ShieldAlert className="h-8 w-8 text-news2-red" />
          </div>
          <CardTitle className="text-2xl">Access Denied</CardTitle>
          <p className="text-slate-600">
            {role ? (
              <span>
                Signed in as <strong>{role}</strong>.
              </span>
            ) : (
              'No active session.'
            )}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="p-4 bg-amber-50/50 border border-amber-200 rounded-lg text-left">
            <div className="flex items-start gap-3">
              <Smartphone className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold text-amber-800 text-sm">
                  This web portal is for <strong>Doctors</strong> and <strong>Facility Admins</strong> only.
                </p>
                <p className="text-amber-700 text-sm mt-1">
                  {isMobileAppRole
                    ? `Your account (${role}) is intended for the Rural Vitals mobile app. Please use the mobile app to manage referrals and triage.`
                    : 'Your role does not have access to this section of the web portal.'}
                </p>
              </div>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <Button
              variant="primary"
              className="flex-1 bg-red-600 hover:bg-red-700 text-white border-transparent"
              onClick={handleSignOut}
              disabled={logoutMutation.isPending}
            >
              <LogOut className="h-4 w-4 mr-2" />
              {logoutMutation.isPending ? 'Signing out…' : 'Sign Out & Return to Login'}
            </Button>
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => window.location.href = '/login'}
            >
              Return to Login
            </Button>
          </div>
          {error && !dismissed && (
            <div className="p-3 bg-red-50 border border-red-200 rounded text-red-800 text-sm">
              {error.message}
              <button
                onClick={() => setDismissed(true)}
                className="ml-2 text-xs underline hover:text-red-600"
              >
                Dismiss
              </button>
            </div>
          )}
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
