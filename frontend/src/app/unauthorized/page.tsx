'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AuthLayout } from '@/components/layouts/public';
import { Logo } from '@/asset/svg/Logo';
import { ShieldAlert } from 'lucide-react';

export default function UnauthorizedPage() {
  return (
    <AuthLayout>
      <Card className="w-full max-w-md mx-auto text-center">
        <CardHeader>
          <div className="w-16 h-16 mx-auto mb-4 bg-news2-red/20 rounded-full flex items-center justify-center">
            <ShieldAlert className="h-8 w-8 text-news2-red" />
          </div>
          <CardTitle className="text-2xl">Access Denied</CardTitle>
          <p className="text-slate-400 mt-2">
            You don't have permission to access this page. Your role doesn't match the required permissions.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="p-4 bg-slate-800/50 border border-slate-700 rounded-lg text-left">
            <p className="text-sm text-slate-300 mb-2">Possible reasons:</p>
            <ul className="text-sm text-slate-400 space-y-1 list-disc list-inside">
              <li>Admin attempting to access Doctor workspace</li>
              <li>Doctor attempting to access Admin workspace</li>
              <li>Session expired or invalid credentials</li>
              <li>RLS (Row Level Security) scope rejection</li>
            </ul>
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <Button variant="primary" className="flex-1" onClick={() => window.location.href = '/login'}>
              Sign In Again
            </Button>
            <Button variant="outline" className="flex-1" onClick={() => window.history.back()}>
              Go Back
            </Button>
          </div>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}