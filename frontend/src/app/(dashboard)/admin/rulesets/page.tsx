'use client';

import { useState } from 'react';
import { DashboardHeader } from '@/components/layouts/dashboard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RulesetEditorForm } from '@/components/form/ruleset-editor-form';
import { Plus, FileText, Clock, CheckCircle } from 'lucide-react';
import type { RulesetPublishData } from '@/types';

const mockRulesets = [
  { id: '1', version: 3, publishedAt: '2026-11-20', isActive: true, signedBy: 'admin@rural-vitals.test' },
  { id: '2', version: 2, publishedAt: '2026-10-15', isActive: false, signedBy: 'admin@rural-vitals.test' },
  { id: '3', version: 1, publishedAt: '2026-09-01', isActive: false, signedBy: 'admin@rural-vitals.test' },
];

export default function AdminRulesetsPage() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (data: RulesetPublishData) => {
    setIsSubmitting(true);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    setIsSubmitting(false);
    setDialogOpen(false);
  };

  return (
    <div className="space-y-6">
      <DashboardHeader
        title="NEWS2 Ruleset Editor"
        subtitle="Edit, Cryptographically Sign & Publish Versioned NEWS2 Rulesets"
        actions={
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4 mr-2" />
            Create New Version
          </Button>
        }
      />

      <Card className="bg-slate-800/50 border-slate-700">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-deep-teal" />
            Published Rulesets
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {mockRulesets.map((ruleset) => (
              <div key={ruleset.id} className="flex items-center justify-between p-4 bg-slate-800/50 border border-slate-700 rounded-lg">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-deep-teal/20 rounded-lg flex items-center justify-center">
                    <span className="text-2xl font-bold text-deep-teal">v{ruleset.version}</span>
                  </div>
                  <div>
                    <p className="font-medium text-white">NEWS2 Ruleset v{ruleset.version}</p>
                    <p className="text-sm text-slate-400">Signed by {ruleset.signedBy}</p>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-2 text-sm text-slate-400">
                    <Clock className="h-4 w-4" />
                    <span>{ruleset.publishedAt}</span>
                  </div>
                  {ruleset.isActive && (
                    <Badge variant="news2-green" className="gap-1.5">
                      <CheckCircle className="h-3 w-3" />
                      Active
                    </Badge>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="bg-slate-800/50 border-slate-700">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-deep-teal" />
            Current Active Thresholds (v3)
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <ThresholdCard title="SpO₂" thresholds={[
              { tier: 'RED', range: '≤ 91%' },
              { tier: 'YELLOW', range: '92-93%' },
              { tier: 'GREEN', range: '≥ 94%' },
            ]} />
            <ThresholdCard title="Heart Rate" thresholds={[
              { tier: 'RED', range: '≤ 40 or ≥ 131' },
              { tier: 'YELLOW', range: '41-50 or 111-130' },
              { tier: 'GREEN', range: '51-110' },
            ]} />
            <ThresholdCard title="Temperature" thresholds={[
              { tier: 'RED', range: '≤ 35.0 or ≥ 39.1°C' },
              { tier: 'YELLOW', range: '35.1-36.0 or 38.1-39.0°C' },
              { tier: 'GREEN', range: '36.1-38.0°C' },
            ]} />
            <ThresholdCard title="BP Systolic" thresholds={[
              { tier: 'RED', range: '≤ 90 or ≥ 220' },
              { tier: 'YELLOW', range: '91-100 or 200-219' },
              { tier: 'GREEN', range: '101-199' },
            ]} />
            <ThresholdCard title="Resp. Rate" thresholds={[
              { tier: 'RED', range: '≤ 8 or ≥ 25' },
              { tier: 'YELLOW', range: '9-11 or 21-24' },
              { tier: 'GREEN', range: '12-20' },
            ]} />
            <ThresholdCard title="ACVPU" thresholds={[
              { tier: 'RED', range: 'U' },
              { tier: 'YELLOW', range: 'V, P' },
              { tier: 'GREEN', range: 'A, C' },
            ]} />
            <ThresholdCard title="O₂ Therapy" thresholds={[
              { tier: 'RED', range: 'Yes (+2)' },
              { tier: 'YELLOW', range: '—' },
              { tier: 'GREEN', range: 'No' },
            ]} />
            <ThresholdCard title="Scoring" thresholds={[
              { tier: 'RED', range: 'Score ≥ 5' },
              { tier: 'YELLOW', range: 'Score 1-4' },
              { tier: 'GREEN', range: 'Score 0' },
            ]} />
          </div>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create NEWS2 Ruleset v{Math.max(...mockRulesets.map((r) => r.version)) + 1}</DialogTitle>
          </DialogHeader>
          <RulesetEditorForm
            onSubmit={handleSubmit}
            isSubmitting={isSubmitting}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ThresholdCard({ title, thresholds }: { title: string; thresholds: { tier: string; range: string }[] }) {
  const tierColors = {
    RED: 'news2-red',
    YELLOW: 'news2-yellow',
    GREEN: 'news2-green',
  } as const;

  return (
    <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4">
      <h4 className="font-medium text-white mb-3">{title}</h4>
      <div className="space-y-2">
        {thresholds.map((t) => (
          <div key={t.tier} className="flex items-center justify-between">
            <Badge variant={tierColors[t.tier as keyof typeof tierColors] as any} className="w-20">
              {t.tier}
            </Badge>
            <span className="text-sm text-slate-300 font-mono">{t.range}</span>
          </div>
        ))}
      </div>
    </div>
  );
}