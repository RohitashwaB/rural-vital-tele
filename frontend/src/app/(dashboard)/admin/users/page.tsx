'use client';

import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { UserProvisionForm } from '@/components/form/user-provision-form';
import { useUsersQuery, useCreateUser, useToggleUserStatus } from '@/hooks/admin.hooks';
import { useCurrentUser } from '@/hooks/auth.hooks';
import type { User, UserProvisionData } from '@/types';

export default function AdminUsersPage() {
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT' | 'ADMIN'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [confirmingDeactivateId, setConfirmingDeactivateId] = useState<string | null>(null);
  const { user: currentUser } = useCurrentUser();
  const { data: usersData, isLoading } = useUsersQuery({
    role: roleFilter === 'ALL' ? undefined : roleFilter,
    search: searchTerm.trim() || undefined,
    limit: 50,
  });
  const createUserMutation = useCreateUser();
  const toggleUserStatusMutation = useToggleUserStatus();

  const handleCreate = async (data: UserProvisionData) => {
    await createUserMutation.mutateAsync(data);
  };

  const usersRaw = usersData ?? [];
  const users: User[] = Array.isArray(usersRaw)
    ? usersRaw
    : (usersRaw as { users?: User[] })?.users ?? [];
  const filteredUsers = users.filter((user: User) => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return true;
    return (
      user.fullName?.toLowerCase().includes(term) ||
      user.username?.toLowerCase().includes(term) ||
      user.phoneE164?.toLowerCase().includes(term)
    );
  });

  const isSelf = (userId: string) => currentUser?.userId === userId;

  const handleToggle = async (user: User) => {
    if (isSelf(user.userId)) return;
    const isDeactivating = user.isActive;
    if (isDeactivating && confirmingDeactivateId !== user.userId) {
      setConfirmingDeactivateId(user.userId);
      return;
    }
    setConfirmingDeactivateId(null);
    await toggleUserStatusMutation.mutateAsync({ id: user.userId, isActive: !user.isActive });
  };

  return (
    <div className="flex flex-col gap-gutter-lg">
      <main className="flex-1 max-w-7xl w-full mx-auto px-page-margin py-gutter-xl grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Left: Filter & User List */}
        <section aria-labelledby="users-list-heading" className="lg:col-span-7 flex flex-col gap-gutter-card">
          <Card variant="outlined" className="p-gutter-lg flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between gap-gutter-sm">
              <h2 id="users-list-heading" className="font-headline text-headline-md text-on-surface">User Directory</h2>
              <span className="font-mono text-mono-sm text-on-surface-variant">GET /api/v1/users</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface-variant">Search Name / Phone</span>
                <input
                  id="user-search"
                  type="text"
                  placeholder="Search staff or patient..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
                />
              </label>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface-variant">Role Filter</span>
                <select
                  id="role-filter"
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value as 'ALL' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT' | 'ADMIN')}
                  className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
                >
                  <option value="ALL">All Roles</option>
                  <option value="DOCTOR">DOCTOR</option>
                  <option value="CAREGIVER">CAREGIVER</option>
                  <option value="PATIENT">PATIENT</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
              </label>
            </div>
          </Card>

          {/* User Cards */}
          {isLoading && (
            <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
              Loading directory…
            </Card>
          )}

          {!isLoading && filteredUsers.map((user: User) => (
            <Card
              key={user.userId}
              variant="outlined"
              className={`p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md ${
                !user.isActive ? 'bg-danger-container/10 border-dashed border-duration-300' : ''
              }`}
            >
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <h3 className="font-title text-title-md text-on-surface">{user.fullName}</h3>
                  <Badge variant={user.role === 'DOCTOR' ? 'primary' : 'outline'}>{user.role}</Badge>
                </div>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  @{user.username} · {user.phoneE164 ?? '—'} · {user.bmdcRegNo ? `BMDC ${user.bmdcRegNo}` : '—'} · {user.facilityName ?? '—'}
                </span>
              </div>
              <div className="flex flex-col sm:flex-row items-center gap-gutter-sm">
                <Badge
                  variant={user.isActive ? 'success' : 'outline'}
                  className={user.isActive ? 'bg-success text-on-success' : 'bg-surface-lowest text-on-surface-variant border-outline'}
                >
                  {user.isActive ? 'ACTIVE' : 'INACTIVE'}
                </Badge>
                {!isSelf(user.userId) && (
                  <Button
                    type="button"
                    variant={user.isActive ? 'outline' : 'secondary'}
                    onClick={() => void handleToggle(user)}
                    disabled={toggleUserStatusMutation.isPending}
                    className={`min-h-auto min-w-auto px-gutter-md py-gutter-xs text-xs ${user.isActive ? 'border-danger text-danger hover:bg-danger hover:text-on-danger' : 'border-success text-success hover:bg-success hover:text-on-success'}`}
                  >
                    {confirmingDeactivateId === user.userId && user.isActive
                      ? 'Confirm deactivate?'
                      : user.isActive
                        ? 'Deactivate'
                        : 'Reactivate'}
                  </Button>
                )}
              </div>
            </Card>
          ))}

          {!isLoading && filteredUsers.length === 0 && (
            <Card variant="outlined" className="p-gutter-lg text-center text-on-surface-variant">
              No users found matching your criteria.
            </Card>
          )}
        </section>

        {/* Right: Provision New User Form */}
        <section aria-labelledby="provision-heading" className="lg:col-span-5 bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <h2 id="provision-heading" className="font-headline text-headline-md text-on-surface">Provision New User</h2>
            <span className="font-mono text-mono-sm text-on-surface-variant">POST /users</span>
          </header>

          <UserProvisionForm onSubmit={handleCreate} isSubmitting={createUserMutation.isPending} />
        </section>
      </main>
    </div>
  );
}
