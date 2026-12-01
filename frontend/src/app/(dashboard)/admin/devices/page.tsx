'use client';

import { useState } from 'react';
import { DashboardHeader } from '@/components/layouts/dashboard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/field';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { EnrollDeviceForm } from '@/components/form/enroll-device-form';
import { Plus, Search, MoreVertical, ShieldCheck, ShieldAlert, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DeviceEnrollData, Facility } from '@/types';

const mockDevices = [
  { id: '1', kid: 'esp32-kit-001', name: 'Rural UHC-1 Kit #1', facility: 'Rural UHC-1', status: 'ACTIVE', enrolledAt: '2026-11-15', revokedAt: null, revokedReason: null },
  { id: '2', kid: 'esp32-kit-002', name: 'Dhaka UHC-1 Kit #1', facility: 'Dhaka UHC-1', status: 'ACTIVE', enrolledAt: '2026-11-10', revokedAt: null, revokedReason: null },
  { id: '3', kid: 'esp32-kit-003', name: 'Chittagong UZHC-3 Kit #1', facility: 'Chittagong UZHC-3', status: 'ACTIVE', enrolledAt: '2026-11-05', revokedAt: null, revokedReason: null },
  { id: '4', kid: 'esp32-kit-004', name: 'Rural UHC-1 Kit #2 (Lost)', facility: 'Rural UHC-1', status: 'REVOKED', enrolledAt: '2026-10-20', revokedAt: '2026-11-20', revokedReason: 'Device lost in flood' },
  { id: '5', kid: 'esp32-kit-005', name: 'MCWC-1 Kit #1 (Pending)', facility: 'MCWC-1', status: 'PENDING', enrolledAt: '2026-11-28', revokedAt: null, revokedReason: null },
];

const mockFacilities: Facility[] = [
  { id: '1', name: 'Rural UHC-1', code: 'RUHC1', district: 'Rangpur', division: 'Rajshahi', facilityType: 'UHC', isActive: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
  { id: '2', name: 'Dhaka UHC-1', code: 'DUHC1', district: 'Dhaka', division: 'Dhaka', facilityType: 'UHC', isActive: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
  { id: '3', name: 'Chittagong UZHC-3', code: 'CUZHC3', district: 'Chittagong', division: 'Chittagong', facilityType: 'UZHC', isActive: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
  { id: '4', name: 'MCWC-1', code: 'MCWC1', district: 'Dhaka', division: 'Dhaka', facilityType: 'MCWC', isActive: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
];

const statusColors = {
  ACTIVE: 'news2-green',
  REVOKED: 'news2-red',
  PENDING: 'news2-yellow',
} as const;

export default function AdminDevicesPage() {
  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const filteredDevices = mockDevices.filter((device) =>
    device.name.toLowerCase().includes(search.toLowerCase()) ||
    device.kid.toLowerCase().includes(search.toLowerCase()) ||
    device.facility.toLowerCase().includes(search.toLowerCase())
  );

  const handleSubmit = async (data: DeviceEnrollData) => {
    setIsSubmitting(true);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    setIsSubmitting(false);
    setDialogOpen(false);
  };

  return (
    <div className="space-y-6">
      <DashboardHeader
        title="Device Enrollment"
        subtitle="Enroll ESP32 ECDSA P-256 Public Keys & Revoke Lost/Stolen Kits"
        actions={
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4 mr-2" />
            Enroll Device
          </Button>
        }
      />

      <Card className="bg-slate-800/50 border-slate-700">
        <CardContent className="p-6">
          <div className="flex flex-col sm:flex-row gap-4 mb-6">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
              <Input
                placeholder="Search devices..."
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
                  <TableHead>Key ID (kid)</TableHead>
                  <TableHead>Device Name</TableHead>
                  <TableHead>Facility</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Enrolled</TableHead>
                  <TableHead>Revoked</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredDevices.map((device) => (
                  <TableRow key={device.id}>
                    <TableCell className="font-mono text-white">{device.kid}</TableCell>
                    <TableCell className="font-medium text-white">{device.name}</TableCell>
                    <TableCell className="text-slate-300">{device.facility}</TableCell>
                    <TableCell>
                      <Badge variant={statusColors[device.status as keyof typeof statusColors] as any}>
                        {device.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-slate-300">{device.enrolledAt}</TableCell>
                    <TableCell className="text-slate-400">{device.revokedAt || '—'}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        {device.status === 'ACTIVE' && (
                          <Button variant="ghost" size="icon" className="text-news2-red hover:text-news2-red" onClick={() => alert('Revoke device')}>
                            <ShieldAlert className="h-4 w-4" />
                          </Button>
                        )}
                        {device.status === 'REVOKED' && (
                          <Button variant="ghost" size="icon" className="text-slate-500" disabled>
                            <WifiOff className="h-4 w-4" />
                          </Button>
                        )}
                        {device.status === 'PENDING' && (
                          <Button variant="ghost" size="icon" className="text-news2-green hover:text-news2-green" onClick={() => alert('Activate device')}>
                            <ShieldCheck className="h-4 w-4" />
                          </Button>
                        )}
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
            <DialogTitle>Enroll ESP32 Device</DialogTitle>
          </DialogHeader>
          <EnrollDeviceForm
            onSubmit={handleSubmit}
            isSubmitting={isSubmitting}
            facilities={mockFacilities}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}