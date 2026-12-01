import { apiClient } from '@/lib/apiClient';
import type { Ruleset, News2Thresholds, RulesetPublishData } from '@/types';

export const rulesetApi = {
  getRuleset: (version?: number) =>
    apiClient.get<Ruleset>('/triage/ruleset', { params: version ? { version } : undefined }),

  publishRuleset: (data: RulesetPublishData) => apiClient.post<Ruleset>('/triage/ruleset', data),

  listRulesets: () => apiClient.get<Ruleset[]>('/triage/ruleset/history'),
};