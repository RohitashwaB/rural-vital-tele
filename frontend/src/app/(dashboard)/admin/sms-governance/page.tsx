'use client';

import { useState } from 'react';
import { DashboardHeader } from '@/components/layouts/dashboard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input, Textarea, Select } from '@/components/ui/field';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Plus, Search, Edit, Trash2, CheckCircle, AlertTriangle } from 'lucide-react';
import { validateSmsContent, SMS_CHAR_LIMITS, SmsTemplateType } from '@/types/sms.types';
import { cn } from '@/lib/utils';
import type { SmsTemplateFormData } from '@/types';

const mockTemplates = [
  { id: '1', type: 'REFERRAL_URGENT', language: 'EN', content: 'URGENT: Referral REF-{{refId}} for patient {{patientUid}}. Tier: {{tier}}. Go to {{facility}} immediately.', maxChars: 160, encoding: 'GSM-7', isActive: true, version: 2 },
  { id: '2', type: 'REFERRAL_URGENT', language: 'BN', content: 'জরুরি: রেফারেল REF-{{refId}} রোগী {{patientUid}}। টিয়ার: {{tier}}। {{facility}}-এ যান।', maxChars: 70, encoding: 'UCS-2', isActive: true, version: 2 },
  { id: '3', type: 'RX_READY', language: 'EN', content: 'Prescription RX-{{rxId}} ready for pickup at {{facility}}. Show this SMS.', maxChars: 160, encoding: 'GSM-7', isActive: true, version: 1 },
  { id: '4', type: 'RX_READY', language: 'BN', content: 'প্রেসক্রিপশন RX-{{rxId}} {{facility}} তে প্রস্তুত। এই এসএমএস দেখান।', maxChars: 70, encoding: 'UCS-2', isActive: true, version: 1 },
  { id: '5', type: 'APPOINTMENT_REMINDER', language: 'EN', content: 'Reminder: Appointment on {{date}} at {{facility}} for patient {{patientUid}}.', maxChars: 160, encoding: 'GSM-7', isActive: true, version: 1 },
];

const mockAuditLogs = [
  { id: '1', action: 'DISPATCH', targetType: 'DISPATCH', targetId: 'sms-001', performedBy: 'dr.rahman@dhaka-uhc.gov.bd', performedByRole: 'DOCTOR', timestamp: '2026-12-01 10:15:22' },
  { id: '2', action: 'TEMPLATE_CHANGE', targetType: 'TEMPLATE', targetId: '1', performedBy: 'admin@rural-vitals.test', performedByRole: 'ADMIN', timestamp: '2026-11-28 14:30:00' },
  { id: '3', action: 'DISPATCH', targetType: 'DISPATCH', targetId: 'sms-002', performedBy: 'dr.karim@chittagong-uzhc.gov.bd', performedByRole: 'DOCTOR', timestamp: '2026-12-01 09:45:10' },
  { id: '4', action: 'CREATE', targetType: 'TEMPLATE', targetId: '5', performedBy: 'admin@rural-vitals.test', performedByRole: 'ADMIN', timestamp: '2026-11-25 11:20:00' },
];

export default function AdminSmsGovernancePage() {
  const [search, setSearch] = useState('');
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<typeof mockTemplates[0] | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<'templates' | 'audit'>('templates');

  const handleTemplateSubmit = async (data: SmsTemplateFormData) => {
    setIsSubmitting(true);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    setIsSubmitting(false);
    setTemplateDialogOpen(false);
    setEditingTemplate(null);
  };

  return (
    <div className="space-y-6">
      <DashboardHeader
        title="SMS Governance"
        subtitle="BTRC Zero-PHI SMS Templates (≤70 BN / ≤160 EN) & DLR Audit Logs"
        actions={
          <Button onClick={() => { setEditingTemplate(null); setTemplateDialogOpen(true); }}>
            <Plus className="h-4 w-4 mr-2" />
            Create Template
          </Button>
        }
      />

      <div className="border-b border-slate-700">
        <nav className="flex gap-4" role="tablist">
          <button
            role="tab"
            aria-selected={activeTab === 'templates'}
            onClick={() => setActiveTab('templates')}
            className={cn(
              'px-4 py-2 text-sm font-medium border-b-2 transition-colors',
              activeTab === 'templates'
                ? 'border-deep-teal text-deep-teal'
                : 'border-transparent text-slate-400 hover:text-white'
            )}
          >
            Templates
          </button>
          <button
            role="tab"
            aria-selected={activeTab === 'audit'}
            onClick={() => setActiveTab('audit')}
            className={cn(
              'px-4 py-2 text-sm font-medium border-b-2 transition-colors',
              activeTab === 'audit'
                ? 'border-deep-teal text-deep-teal'
                : 'border-transparent text-slate-400 hover:text-white'
            )}
          >
            Audit Logs
          </button>
        </nav>
      </div>

      {activeTab === 'templates' && (
        <Card className="bg-slate-800/50 border-slate-700">
          <CardContent className="p-6">
            <div className="flex flex-col sm:flex-row gap-4 mb-6">
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <Input
                  placeholder="Search templates..."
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
                    <TableHead>Type</TableHead>
                    <TableHead>Lang</TableHead>
                    <TableHead>Content Preview</TableHead>
                    <TableHead>Chars/Max</TableHead>
                    <TableHead>Encoding</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Version</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mockTemplates
                    .filter((t) =>
                      t.type.toLowerCase().includes(search.toLowerCase()) ||
                      t.content.toLowerCase().includes(search.toLowerCase())
                    )
                    .map((template) => {
                      const validation = validateSmsContent(template.content, template.language as 'EN' | 'BN');
                      return (
                        <TableRow key={template.id}>
                          <TableCell>
                            <Badge variant="outline">{template.type}</Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant={template.language === 'EN' ? 'news2-green' : 'news2-blue'}>
                              {template.language}
                            </Badge>
                          </TableCell>
                          <TableCell className="max-w-xs truncate text-slate-300">{template.content}</TableCell>
                          <TableCell className="font-mono">
                            {validation.charCount}/{template.maxChars}
                          </TableCell>
                          <TableCell className="text-slate-300">{template.encoding}</TableCell>
                          <TableCell>
                            <Badge variant={template.isActive ? 'news2-green' : 'news2-red'}>
                              {template.isActive ? 'Active' : 'Inactive'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-slate-400">v{template.version}</TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-2">
                              <Button variant="ghost" size="icon" onClick={() => { setEditingTemplate(template); setTemplateDialogOpen(true); }}>
                                <Edit className="h-4 w-4" />
                              </Button>
                              <Button variant="ghost" size="icon" className="text-news2-red hover:text-news2-red">
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {activeTab === 'audit' && (
        <Card className="bg-slate-800/50 border-slate-700">
          <CardContent className="p-6">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead>Performed By</TableHead>
                    <TableHead>Role</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mockAuditLogs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="font-mono text-slate-300">{log.timestamp}</TableCell>
                      <TableCell>
                        <Badge variant={log.action === 'DISPATCH' ? 'news2-green' : log.action === 'TEMPLATE_CHANGE' ? 'news2-yellow' : 'news2-blue'}>
                          {log.action}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-slate-300">{log.targetType}: {log.targetId}</TableCell>
                      <TableCell className="text-slate-300">{log.performedBy}</TableCell>
                      <TableCell>
                        <Badge variant={log.performedByRole === 'ADMIN' ? 'news2-red' : 'news2-blue'}>
                          {log.performedByRole}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={templateDialogOpen} onOpenChange={setTemplateDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingTemplate ? 'Edit Template' : 'Create New Template'}</DialogTitle>
          </DialogHeader>
          <SmsTemplateForm
            onSubmit={handleTemplateSubmit}
            isSubmitting={isSubmitting}
            initialData={editingTemplate ?? undefined}
            onClose={() => setTemplateDialogOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SmsTemplateForm({ onSubmit, isSubmitting, initialData, onClose }: { onSubmit: (data: SmsTemplateFormData & { maxChars: number; encoding: string; isActive: boolean; version: number }) => Promise<void>; isSubmitting: boolean; initialData?: typeof mockTemplates[0]; onClose: () => void }) {
  const [formData, setFormData] = useState<{ type: SmsTemplateType; language: 'EN' | 'BN'; content: string }>({
    type: 'REFERRAL_URGENT',
    language: 'EN',
    content: '',
  });

  const validation = validateSmsContent(formData.content, formData.language);
  const maxChars = SMS_CHAR_LIMITS[formData.language];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({ ...formData, maxChars, encoding: formData.language === 'EN' ? 'GSM-7' : 'UCS-2', isActive: true, version: 1 });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 p-4">
      <Select
        label="Template Type"
        options={[
          { value: 'REFERRAL_URGENT', label: 'Referral Urgent' },
          { value: 'RX_READY', label: 'Prescription Ready' },
          { value: 'APPOINTMENT_REMINDER', label: 'Appointment Reminder' },
        ]}
        value={formData.type}
        onChange={(e) => setFormData((prev) => ({ ...prev, type: e.target.value as SmsTemplateType, content: '' }))}
      />

      <Select
        label="Language"
        options={[
          { value: 'EN', label: 'English (GSM-7, max 160 chars)' },
          { value: 'BN', label: 'Bangla (UCS-2, max 70 chars)' },
        ]}
        value={formData.language}
        onChange={(e) => setFormData((prev) => ({ ...prev, language: e.target.value as 'EN' | 'BN', content: '' }))}
      />

      <Textarea
        label="Template Content"
        placeholder="Use variables like {{refId}}, {{patientUid}}, {{tier}}, {{facility}}, {{rxId}}, {{date}}"
        value={formData.content}
        onChange={(e) => setFormData((prev) => ({ ...prev, content: e.target.value }))}
        rows={4}
        helperText={`${validation.charCount}/${maxChars} characters (${formData.language === 'EN' ? 'GSM-7' : 'UCS-2'})`}
        error={!validation.valid ? 'Exceeds character limit' : undefined}
      />

      <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4">
        <h4 className="font-medium text-white mb-3">Available Variables</h4>
        <div className="flex flex-wrap gap-2">
          {['refId', 'patientUid', 'tier', 'facility', 'rxId', 'date'].map((v) => (
            <code key={v} className="px-2 py-1 bg-slate-700 rounded text-sm text-slate-300 font-mono">{`{{${v}}}`}</code>
          ))}
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
<Button type="submit" variant="primary" disabled={isSubmitting || !validation.valid}>
           {isSubmitting ? 'Saving...' : initialData ? 'Update Template' : 'Create Template'}
         </Button>
      </DialogFooter>
    </form>
  );
}