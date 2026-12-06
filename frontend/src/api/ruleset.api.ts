import { apiClient } from '@/lib/apiClient';
import type { Ruleset, RulesetPublishData, PaginatedResponse } from '@/types';

export const rulesetApi = {
  getRuleset: () => apiClient.get<Ruleset>('/triage/ruleset'),

  publishRuleset: (data: RulesetPublishData) => apiClient.post<Ruleset>('/triage/ruleset', data),

  listRulesets: () => apiClient.get<PaginatedResponse<Ruleset>>('/triage/rulesets'),
};