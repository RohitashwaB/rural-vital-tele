'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { smsApi } from '@/api';

export function useSmsTemplates() {
  return useQuery({
    queryKey: ['sms-templates'],
    queryFn: () => smsApi.listTemplates(),
    staleTime: 5 * 60 * 1000,
  });
}

export function useDispatchSms() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { patientId: string; encounterId?: string; prescriptionId?: string; templateCode: string; language?: 'BN' | 'EN' }) =>
      smsApi.dispatchSms(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sms-logs'] });
    },
  });
}

export function useSmsDispatchLogs(params?: { patientId?: string; status?: 'QUEUED' | 'SENT_TO_GATEWAY' | 'DELIVERED' | 'FAILED' | 'BLOCKED_NO_CONSENT'; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['sms-logs', params],
    queryFn: () => smsApi.getDispatchLogs(params),
    refetchInterval: 60000,
  });
}