'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { smsApi } from '@/api';
import type { SmsDispatchRequest, SmsDispatchLog, SmsTemplate } from '@/types';

export function useSmsTemplates(params?: { type?: string; language?: string; isActive?: boolean }) {
  return useQuery({
    queryKey: ['sms-templates', params],
    queryFn: () => smsApi.listTemplates(params),
    staleTime: 5 * 60 * 1000,
  });
}

export function useDispatchSms() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: SmsDispatchRequest) => smsApi.dispatchSms(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sms-audit-logs'] });
    },
  });
}

export function useSmsDispatchLogs(params?: {
  templateId?: string;
  status?: string;
  patientUid?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}) {
  return useQuery({
    queryKey: ['sms-dispatch-logs', params],
    queryFn: () => smsApi.getDispatchLogs(params),
    refetchInterval: 60000,
  });
}