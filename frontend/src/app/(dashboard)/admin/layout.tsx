'use client';

import { RoleGuard } from '@/components/common/RoleGuard';
import { DashboardShell } from '@/components/layouts/dashboard';
import { NavItem } from '@/types';
import { LayoutDashboard, Users, Cpu, FileText, MessageSquare, ListChecks } from 'lucide-react';

const adminNavItems: NavItem[] = [
  { label: 'System Health', href: '/admin', icon: LayoutDashboard, roles: ['ADMIN'] },
  { label: 'User Provisioning', href: '/admin/users', icon: Users, roles: ['ADMIN'] },
  { label: 'Device Enrollment', href: '/admin/devices', icon: Cpu, roles: ['ADMIN'] },
  { label: 'NEWS2 Rulesets', href: '/admin/rulesets', icon: FileText, roles: ['ADMIN'] },
  { label: 'SMS Governance', href: '/admin/sms-governance', icon: MessageSquare, roles: ['ADMIN'] },
  { label: 'Audit Ledger', href: '/admin/audit', icon: ListChecks, roles: ['ADMIN'] },
];

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <RoleGuard allowedRoles={['ADMIN']}>
      <DashboardShell
        navItems={adminNavItems}
        userName="System Admin"
        userRole="ADMIN"
        onLogout={() => window.location.href = '/login'}
      >
        {children}
      </DashboardShell>
    </RoleGuard>
  );
}