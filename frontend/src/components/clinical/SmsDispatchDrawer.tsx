'use client';

import { useState } from 'react';
import { Send, CheckCircle, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Drawer, DrawerContent } from '@/components/ui/drawer';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { validateSmsContent } from '@/types/sms.types';
import type { SmsTemplate, SmsDispatchRequest } from '@/types';

interface SmsDispatchDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: SmsTemplate[];
  patientUid: string;
  referralId?: string;
  prescriptionId?: string;
  onDispatch: (data: SmsDispatchRequest) => Promise<void>;
}

export function SmsDispatchDrawer({ open, onOpenChange, templates, patientUid, referralId, prescriptionId, onDispatch }: SmsDispatchDrawerProps) {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);

  const selectedTemplate = templates.find((t) => t.id === selectedTemplateId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTemplate || !recipientPhone) return;

    setSending(true);
    setResult(null);

    try {
      await onDispatch({
        templateId: selectedTemplateId,
        recipientPhone,
        patientUid,
        referralId,
        prescriptionId,
        variables,
      });
      setResult({ success: true, message: 'SMS dispatched successfully' });
      setTimeout(() => onOpenChange(false), 2000);
    } catch (error) {
      setResult({ success: false, message: error instanceof Error ? error.message : 'Failed to send SMS' });
    } finally {
      setSending(false);
    }
  };

  const handleVariableChange = (key: string, value: string) => {
    setVariables((prev) => ({ ...prev, [key]: value }));
  };

  const extractVariables = (content: string): string[] => {
    const matches = content.match(/\{\{(\w+)\}\}/g);
    return matches ? matches.map((m) => m.slice(2, -2)) : [];
  };

  const templateVars = selectedTemplate ? extractVariables(selectedTemplate.content) : [];

  if (!open) return null;

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Dispatch Zero-PHI SMS" size="md">
      <DrawerContent>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">Template</label>
            <select
              value={selectedTemplateId}
              onChange={(e) => { setSelectedTemplateId(e.target.value); setVariables({}); }}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-md text-white focus:outline-none focus:ring-2 focus:ring-deep-teal"
            >
              <option value="">Select template</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.type} ({t.language}) - v{t.version}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">Recipient Phone</label>
            <Input
              type="tel"
              value={recipientPhone}
              onChange={(e) => setRecipientPhone(e.target.value)}
              placeholder="+8801XXXXXXXXX"
              required
            />
          </div>

          {selectedTemplate && (
            <>
              <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4">
                <div className="flex items-center gap-2 mb-2">
                  <Badge variant={selectedTemplate.language === 'EN' ? 'news2-green' : 'news2-blue'}>
                    {selectedTemplate.language}
                  </Badge>
                  <Badge variant="outline">{selectedTemplate.encoding}</Badge>
                  <span className="text-sm text-slate-400 ml-auto">
                    {validateSmsContent(selectedTemplate.content, selectedTemplate.language).charCount}/{selectedTemplate.maxChars}
                  </span>
                </div>
                <p className="text-sm text-white font-mono whitespace-pre-wrap">{selectedTemplate.content}</p>
              </div>

              {templateVars.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-sm font-medium text-slate-300">Template Variables</h4>
                  {templateVars.map((key) => (
                    <div key={key}>
                      <label className="block text-sm font-medium text-slate-300 mb-1 capitalize">{key.replace(/_/g, ' ')}</label>
                      <Input
                        value={variables[key] || ''}
                        onChange={(e) => handleVariableChange(key, e.target.value)}
                        placeholder={`Enter ${key.replace(/_/g, ' ')}`}
                      />
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between pt-4 border-t border-slate-700">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-slate-400">Patient:</span>
                  <code className="text-white font-mono bg-slate-800 px-2 py-1 rounded">{patientUid}</code>
                </div>
                {referralId && (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-slate-400">Referral:</span>
                    <code className="text-white font-mono bg-slate-800 px-2 py-1 rounded">{referralId}</code>
                  </div>
                )}
              </div>
            </>
          )}

          {result && (
            <div className={cn(
              'p-3 rounded-lg text-sm',
              result.success ? 'bg-news2-green/10 border border-news2-green/30 text-news2-green' : 'bg-news2-red/10 border border-news2-red/30 text-news2-red'
            )}>
              <div className="flex items-center gap-2">
                {result.success ? <CheckCircle className="h-4 w-4" /> : <X className="h-4 w-4" />}
                {result.message}
              </div>
            </div>
          )}

          <div className="flex gap-3 pt-4">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="flex-1">
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="flex-1" disabled={sending || !selectedTemplate || !recipientPhone}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Send className="h-4 w-4 mr-2" />}
              {sending ? 'Sending...' : 'Dispatch SMS'}
            </Button>
          </div>
        </form>
      </DrawerContent>
    </Drawer>
  );
}