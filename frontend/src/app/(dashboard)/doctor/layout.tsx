'use client';

import { RoleGuard } from '@/components/common/RoleGuard';
import { DashboardShell } from '@/components/layouts/dashboard';
import { NavItem } from '@/types';
import { LayoutDashboard, Users, FileText, MessageSquare } from 'lucide-react';

const doctorNavItems: NavItem[] = [
  { label: 'Triage Queue', href: '/doctor', icon: LayoutDashboard, roles: ['DOCTOR'], badge: 3 },
  { label: 'Patients', href: '/doctor/patients', icon: Users, roles: ['DOCTOR'] },
  { label: 'Referrals', href: '/doctor/referrals', icon: FileText, roles: ['DOCTOR'] },
  { label: 'SMS Dispatch', href: '/doctor/sms', icon: MessageSquare, roles: ['DOCTOR'] },
];

export default function DoctorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <RoleGuard allowedRoles={['DOCTOR']}>
      <DashboardShell
        navItems={doctorNavItems}
        userName="Dr. A. Rahman"
        userRole="DOCTOR"
        onLogout={() => window.location.href = '/login'}
      >
        {children}
      </DashboardShell>
    </RoleGuard>
  );
}