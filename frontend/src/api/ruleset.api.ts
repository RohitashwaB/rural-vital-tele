import { apiClient } from '@/lib/apiClient';
import type { Ruleset, RulesetPublishData } from '@/types';

export const rulesetApi = {
  getRuleset: () => apiClient.get<Ruleset>('/triage/ruleset'),

  publishRuleset: (data: RulesetPublishData) => apiClient.post<Ruleset>('/triage/ruleset', data),

  listRulesets: () => apiClient.get<Ruleset[]>('/triage/rulesets'),
};