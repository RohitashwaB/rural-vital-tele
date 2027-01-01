'use client';

import { useState } from 'react';
import { Send, CheckCircle, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent } from '@/components/ui/drawer';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { SmsTemplate } from '@/types';

interface SmsDispatchDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: SmsTemplate[];
  patientId: string;
  encounterId?: string;
  referralId?: string;
  prescriptionId?: string;
  onDispatch: (data: { patientId: string; encounterId?: string; prescriptionId?: string; templateCode: string; language?: 'BN' | 'EN' }) => Promise<void>;
}

export function SmsDispatchDrawer({ open, onOpenChange, templates, patientId, encounterId, referralId, prescriptionId, onDispatch }: SmsDispatchDrawerProps) {
  const [selectedTemplateCode, setSelectedTemplateCode] = useState<string>('');
  const [selectedLanguage, setSelectedLanguage] = useState<'BN' | 'EN'>('BN');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);

  const activeTemplates = templates.filter((t) => t.isActive);
  const selectedTemplate = activeTemplates.find(
    (t) => t.templateCode === selectedTemplateCode && t.language === selectedLanguage,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTemplate) return;

    setSending(true);
    setResult(null);

    try {
      await onDispatch({
        patientId,
        encounterId,
        prescriptionId,
        templateCode: selectedTemplate.templateCode,
        language: selectedLanguage,
      });
      setResult({ success: true, message: 'Zero-PHI SMS dispatched to BTRC gateway.' });
      setSelectedTemplateCode('');
    } catch (error) {
      const e = error as { message?: string; details?: unknown };
      const baseMsg = e?.message ?? 'Failed to send SMS';
      const rawDetails = e?.details;
      if (Array.isArray(rawDetails) && rawDetails.length > 0) {
        const isIssueObjects = rawDetails.every(
          (d): d is { path?: string; message?: string } =>
            typeof d === 'object' && d !== null && ('path' in d || 'message' in d)
        );
        if (isIssueObjects) {
          const issues = rawDetails as Array<{ path?: string; message?: string }>;
          setResult({
            success: false,
            message: `Validation failed: ${issues.map((d) => `${d.path ?? 'field'}: ${d.message ?? ''}`).join('; ')}`,
          });
        } else {
          const fields = rawDetails.filter((d): d is string => typeof d === 'string' && d.trim().length > 0);
          setResult({
            success: false,
            message: fields.length > 0 ? `${baseMsg} (${fields.join(', ')})` : baseMsg,
          });
        }
      } else {
        setResult({ success: false, message: baseMsg });
      }
    } finally {
      setSending(false);
    }
  };

  const templateCodes = [...new Set(activeTemplates.map((t) => t.templateCode))];
  const inputClass =
    'w-full min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container';

  if (!open) return null;

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Dispatch Zero-PHI SMS" size="md">
      <DrawerContent>
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-gutter-lg bg-surface text-on-surface">
          <div className="flex flex-col gap-gutter-xs">
            <label className="font-label text-label-md text-on-surface-variant">Template</label>
            <select value={selectedTemplateCode} onChange={(e) => setSelectedTemplateCode(e.target.value)} className={inputClass}>
              <option value="">Select template</option>
              {templateCodes.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <label className="font-label text-label-md text-on-surface-variant">Language</label>
            <select
              value={selectedLanguage}
              onChange={(e) => setSelectedLanguage(e.target.value as 'BN' | 'EN')}
              className={inputClass}
            >
              <option value="BN">Bangla (BN)</option>
              <option value="EN">English (EN)</option>
            </select>
          </div>

          {selectedTemplate && (
            <div className="bg-surface-lowest border border-outline rounded-md p-gutter-md flex flex-col gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm">
                <Badge variant={selectedTemplate.language === 'EN' ? 'news2-green' : 'primary'}>{selectedTemplate.language}</Badge>
                <Badge variant="outline">{selectedTemplate.encodingType}</Badge>
                <span className="font-mono text-mono-sm text-on-surface-variant ml-auto tabular-nums">
                  {selectedTemplate.charCount} chars / {selectedTemplate.segmentCount} seg
                </span>
              </div>
              <p className="font-mono text-mono-sm text-on-surface whitespace-pre-wrap">{selectedTemplate.bodyTemplate}</p>
            </div>
          )}

          <div className="flex flex-col gap-gutter-xs bg-surface-container border border-outline rounded-md p-gutter-md">
            <span className="font-mono text-mono-sm text-on-surface-variant">
              Patient: <span className="text-on-surface">{patientId}</span>
            </span>
            {referralId && (
              <span className="font-mono text-mono-sm text-on-surface-variant">
                Referral: <span className="text-on-surface">{referralId}</span>
              </span>
            )}
            <span className="font-body text-body-md text-on-surface-variant">
              Only the opaque reference code (RVT-####) is sent — zero PHI.
            </span>
          </div>

          {result && (
            <div
              className={cn(
                'p-gutter-md rounded-md text-body-md flex items-center gap-gutter-sm border',
                result.success
                  ? 'bg-success-container text-on-success-container border-primary'
                  : 'bg-danger-container text-on-danger-container border-danger',
              )}
            >
              {result.success ? <CheckCircle className="h-5 w-5" /> : <X className="h-5 w-5" />}
              {result.message}
            </div>
          )}

          <div className="flex gap-gutter-md">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="flex-1">
              Close
            </Button>
            <Button type="submit" variant="primary" className="flex-1" disabled={sending || !selectedTemplate}>
              {sending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
              {sending ? 'Sending…' : 'Dispatch SMS'}
            </Button>
          </div>
        </form>
      </DrawerContent>
    </Drawer>
  );
}