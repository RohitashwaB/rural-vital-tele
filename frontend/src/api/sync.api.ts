import { apiClient } from '@/lib/apiClient';
import type { VerificationResult } from '@/types';

export const syncApi = {
  pullDelta: (since: number) => apiClient.get<{
    users: unknown[];
    devices: unknown[];
    ruleset: unknown;
    formulary: unknown[];
    patients: unknown[];
    referrals: unknown[];
    prescriptions: unknown[];
  }>(`/sync/pull?since=${since}`),

  verifyOfflinePayload: (payload: unknown) => apiClient.post<VerificationResult>('/verify', { payload }),

  pushMutations: (mutations: unknown[]) => apiClient.post('/sync/push', { mutations }),
};