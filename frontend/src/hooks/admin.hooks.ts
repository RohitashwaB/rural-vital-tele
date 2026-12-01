'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { userApi, deviceApi, rulesetApi, smsApi, syncApi } from '@/api';
import type { UserProvisionData, DeviceEnrollData, RulesetPublishData, SmsTemplateFormData, News2Thresholds } from '@/types';

export function useUsers(params?: { role?: string; facilityId?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['users', params],
    queryFn: () => userApi.listUsers(params),
  });
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UserProvisionData) => userApi.createUser(data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['users'] }),
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<UserProvisionData> }) => userApi.updateUser(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['users'] }),
  });
}

export function useDevices(params?: { facilityId?: string; status?: string }) {
  return useQuery({
    queryKey: ['devices', params],
    queryFn: () => deviceApi.listDevices(params),
  });
}

export function useEnrollDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: DeviceEnrollData) => deviceApi.enrollDevice(data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['devices'] }),
  });
}

export function useRevokeDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => deviceApi.revokeDevice(id, reason),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['devices'] }),
  });
}

export function useRuleset(version?: number) {
  return useQuery({
    queryKey: ['ruleset', version],
    queryFn: () => rulesetApi.getRuleset(version),
  });
}

export function usePublishRuleset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: RulesetPublishData) => rulesetApi.publishRuleset(data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ruleset'] }),
  });
}

export function useAuditLogs(params?: { page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['audit-logs', params],
    queryFn: () => syncApi.pullDelta(Date.now() - 30 * 24 * 60 * 60 * 1000),
  });
}

export function useCreateSmsTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: SmsTemplateFormData) => smsApi.createTemplate(data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sms-templates'] }),
  });
}

export function useUpdateSmsTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<SmsTemplateFormData> }) => smsApi.updateTemplate(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sms-templates'] }),
  });
}

export function useDeleteSmsTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => smsApi.deleteTemplate(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sms-templates'] }),
  });
}

export function useSmsAuditLogs(params?: { action?: string; targetType?: string; from?: string; to?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['sms-audit-logs', params],
    queryFn: () => smsApi.getAuditLogs(params),
  });
}