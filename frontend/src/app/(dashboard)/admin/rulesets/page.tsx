'use client';

import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useRuleset, useRulesets, usePublishRuleset } from '@/hooks/admin.hooks';
import type { News2Thresholds, Ruleset } from '@/types';

export default function AdminRulesetsPage() {
  const { data: activeRulesetData } = useRuleset();
  const { data: rulesetsData } = useRulesets();
  const publishMutation = usePublishRuleset();

  const activeRuleset = activeRulesetData;
  const rulesets = rulesetsData || [];
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishFieldErrors, setPublishFieldErrors] = useState<Record<string, string>>({});
  const [rulesetFeedbackOpen, setRulesetFeedbackOpen] = useState(false);

  const handlePublish = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
      setPublishError(null);
      setPublishFieldErrors({});
      const formData = new FormData(e.currentTarget);
      const versionTag = formData.get('versionTag') as string;
      const singleParamRed = formData.get('singleParamRed') === 'true';
      const redScoreThreshold = Number(formData.get('redScoreThreshold'));
      const yellowScoreThreshold = Number(formData.get('yellowScoreThreshold'));
      const adminSignatureB64 = formData.get('adminSignatureB64') as string;

      const thresholds: News2Thresholds = {
        redScoreThreshold,
        yellowScoreThreshold,
        singleParamRed,
      };

      try {
        await publishMutation.mutateAsync({
          versionTag,
          thresholds,
          adminSignatureB64,
        });
        setRulesetFeedbackOpen(true);
        setTimeout(() => setRulesetFeedbackOpen(false), 4000);
    } catch (err) {
      const e = err as { message?: string; details?: unknown } | undefined;
      const baseMsg = e?.message ?? 'Failed to publish ruleset';
      const rawDetails = e?.details;
      if (Array.isArray(rawDetails) && rawDetails.length > 0) {
        const isIssueObjects = rawDetails.every(
          (d): d is { path?: string; message?: string } =>
            typeof d === 'object' && d !== null && ('path' in d || 'message' in d)
        );
        if (isIssueObjects) {
          const issues = rawDetails as Array<{ path?: string; message?: string }>;
          const entries = Object.fromEntries(
            issues.map((d) => [String(d.path ?? 'field'), String(d.message ?? '')])
          ) as Record<string, string>;
          setPublishFieldErrors(entries);
          setPublishError(`Validation failed: ${issues.map((d) => `${d.path ?? 'field'}: ${d.message ?? ''}`).join('; ')}`);
        } else {
          const fields = rawDetails.filter((d): d is string => typeof d === 'string' && d.trim().length > 0);
          setPublishFieldErrors({});
          setPublishError(fields.length > 0 ? `${baseMsg} (${fields.join(', ')})` : baseMsg);
        }
      } else {
        setPublishFieldErrors({});
        setPublishError(baseMsg);
      }
    }
  };

  return (
    <div className="flex flex-col gap-gutter-xl">
      {/* Active Ruleset Banner */}
      <section aria-labelledby="active-ruleset-heading" className="bg-surface-lowest border border-primary rounded-md p-gutter-xl flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <h2 id="active-ruleset-heading" className="font-headline text-headline-md text-on-surface">
              Active Ruleset: {activeRuleset?.versionTag || 'NEWS2-BD-1.0.0'}
            </h2>
            <Badge variant="success">ACTIVE</Badge>
          </div>
          <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
            Published {activeRuleset?.publishedAt ? new Date(activeRuleset.publishedAt).toLocaleDateString() : '01 Nov 2026'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
          <Card variant="filled" className="bg-danger-container border border-danger rounded p-gutter-md flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-danger-container">RED Threshold</span>
            <span className="font-mono text-mono-lg text-on-danger-container tabular-nums">
              ≥ {activeRuleset?.thresholds?.redScoreThreshold || 7} (or Single Param 3)
            </span>
          </Card>
          <Card variant="filled" className="bg-warning-container border border-warning-accent rounded p-gutter-md flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-warning-container">YELLOW Threshold</span>
            <span className="font-mono text-mono-lg text-on-warning-container tabular-nums">
              {activeRuleset?.thresholds?.yellowScoreThreshold || 5} – {((activeRuleset?.thresholds?.redScoreThreshold || 7) - 1)}
            </span>
          </Card>
          <Card variant="filled" className="bg-surface-container border border-outline rounded p-gutter-md flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">SHA-256 Digest</span>
            <span className="font-mono text-mono-sm text-on-surface tabular-nums break-all">
              {activeRuleset?.sha256Digest || 'e3b0c44298fc1c14…991b7852b855'}
            </span>
          </Card>
        </div>
      </section>

      {/* Publish New Ruleset Version */}
      <section aria-labelledby="publish-heading" className="bg-surface-lowest border border-outline rounded-md p-gutter-xl flex flex-col gap-gutter-md">
        <h2 id="publish-heading" className="font-headline text-headline-md text-on-surface">Publish New Signed Ruleset</h2>

        <form id="ruleset-form" onSubmit={(e) => void handlePublish(e)} className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
          {publishError && (
            <div className="md:col-span-2 bg-danger-container border border-danger rounded p-gutter-md font-label text-label-lg text-on-danger-container" role="alert">
              {publishError}
              {Object.keys(publishFieldErrors).length > 0 && (
                <ul className="list-disc pl-4 mt-gutter-sm space-y-gutter-xs text-on-danger-container">
                  {Object.entries(publishFieldErrors).map(([field, message]) => (
                    <li key={field} className="font-label text-label-md text-on-danger-container">
                      {field}: {message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Version Tag</span>
            <input
              name="versionTag"
              type="text"
              placeholder="NEWS2-BD-1.1.0"
              required
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-mono text-mono-sm"
            />
          </label>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Single Parameter Red Override</span>
            <select
              name="singleParamRed"
              required
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-body text-body-md"
            >
              <option value="true" selected>Enabled (true)</option>
              <option value="false">Disabled (false)</option>
            </select>
          </label>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Red Score Threshold (1–20)</span>
            <input
              name="redScoreThreshold"
              type="number"
              defaultValue="7"
              min="1"
              max="20"
              required
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-mono text-mono-md tabular-nums"
            />
          </label>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Yellow Score Threshold (&lt; Red)</span>
            <input
              name="yellowScoreThreshold"
              type="number"
              defaultValue="5"
              min="1"
              max="19"
              required
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-mono text-mono-md tabular-nums"
            />
          </label>

          <label className="md:col-span-2 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-on-surface-variant">Admin Cryptographic Signature (Base64)</span>
            <input
              name="adminSignatureB64"
              type="text"
              placeholder="admin_signature_b64"
              required
              className="min-h-12 px-gutter-md bg-surface-lowest text-on-surface border border-outline rounded font-mono text-mono-sm"
            />
          </label>

          {rulesetFeedbackOpen && (
            <div className="bg-primary-container border border-primary rounded p-gutter-md items-center gap-gutter-sm">
              <span className="material-symbols-outlined text-title-md text-on-primary-container" aria-hidden="true">check_circle</span>
              <span className="font-label text-label-lg text-on-primary-container">New ruleset signed and activated across gateway and edge sync.</span>
            </div>
          )}

          <div className="md:col-span-2 flex justify-end">
            <Button type="submit" variant="primary" size="lg" loading={publishMutation.isPending}>
              Publish Active Ruleset
            </Button>
          </div>
        </form>
      </section>

      {/* Ruleset History */}
      <section aria-label="Ruleset History" className="bg-surface-lowest border border-outline rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <h2 className="font-headline text-headline-md text-on-surface">Ruleset History</h2>
        <div className="space-y-gutter-md">
          {rulesets.map((ruleset: Ruleset) => (
            <Card key={ruleset.rulesetId} variant="outlined" className="p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md">
              <div className="flex items-center gap-gutter-md flex-1 min-w-0">
                <div className="w-11 h-11 rounded bg-primary/10 flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-title-lg text-primary" aria-hidden="true">hash</span>
                </div>
                <div className="flex flex-col min-w-0">
                  <p className="font-title text-title-md text-on-surface truncate">{ruleset.versionTag}</p>
                  <p className="font-body text-body-md text-on-surface-variant">
                    Signed by {ruleset.signedByName || 'Unknown'} · {ruleset.publishedAt ? new Date(ruleset.publishedAt).toLocaleString() : 'Unknown'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-gutter-md flex-wrap">
                <div className="flex items-center gap-gutter-sm text-on-surface-variant">
                  <span className="font-mono text-mono-sm">SHA-256: {ruleset.sha256Digest?.slice(0, 16)}…</span>
                </div>
                <Badge variant={ruleset.isActive ? 'success' : 'outline'}>
                  {ruleset.isActive ? 'ACTIVE' : 'INACTIVE'}
                </Badge>
              </div>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}