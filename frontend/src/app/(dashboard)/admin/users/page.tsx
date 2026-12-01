'use client';

import { useState } from 'react';
import { DashboardHeader } from '@/components/layouts/dashboard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/field';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { UserProvisionForm } from '@/components/form/user-provision-form';
import { Plus, Search, MoreVertical, Edit, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { UserProvisionData } from '@/types';

const mockUsers = [
  { id: '1', email: 'admin@rural-vitals.test', name: 'System Admin', role: 'ADMIN', facility: 'Central HQ', bmdcRegNo: null, isActive: true },
  { id: '2', email: 'dr.rahman@dhaka-uhc.gov.bd', name: 'Dr. A. Rahman', role: 'DOCTOR', facility: 'Dhaka UHC-1', bmdcRegNo: 'BMDC-12345', isActive: true },
  { id: '3', email: 'dr.karim@chittagong-uzhc.gov.bd', name: 'Dr. K. Karim', role: 'DOCTOR', facility: 'Chittagong UZHC-3', bmdcRegNo: 'BMDC-67890', isActive: true },
  { id: '4', email: 'chw.jahan@rural-clinic.gov.bd', name: 'Jahan Ara', role: 'CAREGIVER', facility: 'Rural UHC-1', bmdcRegNo: null, isActive: true },
  { id: '5', email: 'patient.ahmed@email.com', name: 'Ahmed Ali', role: 'PATIENT', facility: 'Rural UHC-1', bmdcRegNo: null, isActive: true },
];

const mockFacilities = [
  { id: '1', name: 'Central HQ' },
  { id: '2', name: 'Dhaka UHC-1' },
  { id: '3', name: 'Chittagong UZHC-3' },
  { id: '4', name: 'Rural UHC-1' },
];

export default function AdminUsersPage() {
  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<typeof mockUsers[0] | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const filteredUsers = mockUsers.filter((user) =>
    user.name.toLowerCase().includes(search.toLowerCase()) ||
    user.email.toLowerCase().includes(search.toLowerCase()) ||
    user.facility.toLowerCase().includes(search.toLowerCase())
  );

  const roleColors = {
    ADMIN: 'news2-red',
    DOCTOR: 'news2-blue',
    CAREGIVER: 'news2-yellow',
    PATIENT: 'news2-green',
  } as const;

  const handleSubmit = async (data: UserProvisionData) => {
    setIsSubmitting(true);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    setIsSubmitting(false);
    setDialogOpen(false);
    setEditingUser(null);
  };

  return (
    <div className="space-y-6">
      <DashboardHeader
        title="User Provisioning"
        subtitle="Provision Doctor (BMDC), Caregiver (CHW), Patient & Facility Scopes"
        actions={
          <Button onClick={() => { setEditingUser(null); setDialogOpen(true); }}>
            <Plus className="h-4 w-4 mr-2" />
            Add User
          </Button>
        }
      />

      <Card className="bg-slate-800/50 border-slate-700">
        <CardContent className="p-6">
          <div className="flex flex-col sm:flex-row gap-4 mb-6">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
              <Input
                placeholder="Search users..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Facility</TableHead>
                  <TableHead>BMDC Reg. No.</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsers.map((user) => (
                  <TableRow key={user.id}>
                    <TableCell className="font-medium text-white">{user.name}</TableCell>
                    <TableCell className="text-slate-300">{user.email}</TableCell>
                    <TableCell>
                      <Badge variant={roleColors[user.role as keyof typeof roleColors] as any}>
                        {user.role}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-slate-300">{user.facility}</TableCell>
                    <TableCell className="font-mono text-slate-400">{user.bmdcRegNo || '—'}</TableCell>
                    <TableCell>
                      <Badge variant={user.isActive ? 'news2-green' : 'news2-red'}>
                        {user.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button variant="ghost" size="icon" onClick={() => { setEditingUser(user); setDialogOpen(true); }}>
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="text-news2-red hover:text-news2-red">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingUser ? 'Edit User' : 'Provision New User'}</DialogTitle>
          </DialogHeader>
          <UserProvisionForm
            onSubmit={handleSubmit}
            isSubmitting={isSubmitting}
            facilities={mockFacilities}
            initialData={
              editingUser
                ? {
                    email: editingUser.email,
                    name: editingUser.name,
                    role: editingUser.role as 'DOCTOR' | 'CAREGIVER' | 'PATIENT',
                    bmdcRegNo: editingUser.bmdcRegNo ?? undefined,
                  }
                : undefined
            }
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}