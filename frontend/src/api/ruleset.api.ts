import { apiClient } from '@/lib/apiClient';
import type { Ruleset, RulesetPublishData } from '@/types';

export const rulesetApi = {
  getRuleset: () => apiClient.get<Ruleset>('/triage/ruleset'),

  publishRuleset: (data: RulesetPublishData) =>
    apiClient.post<Ruleset>('/triage/ruleset', {
      version_tag: data.versionTag,
      thresholds: data.thresholds,
      admin_signature_b64: data.adminSignatureB64,
    }),

  listRulesets: () => apiClient.get<Ruleset[]>('/triage/rulesets'),
};