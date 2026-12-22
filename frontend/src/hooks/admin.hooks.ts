'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { userApi, deviceApi, rulesetApi, smsApi, syncApi, facilityApi, healthApi } from '@/api';
import type { UserProvisionData, DeviceEnrollData, RulesetPublishData } from '@/types';

export function useHealthzQuery() {
  return useQuery({
    queryKey: ['healthz'],
    queryFn: () => healthApi.getHealthz(),
    refetchInterval: 30000,
  });
}

export function useFacilitiesQuery(params?: { tierLevel?: string; search?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['facilities', params],
    queryFn: () => facilityApi.listFacilities(params),
  });
}

export function useUsersQuery(params?: { role?: string; facilityId?: string; page?: number; limit?: number; search?: string }) {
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

export function useToggleUserStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      userApi.toggleUserStatus(id, isActive),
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

export function useDevicesQuery(params?: { status?: 'ACTIVE' | 'SUSPENDED' | 'REVOKED'; facilityId?: string; page?: number; limit?: number }) {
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

export function useRuleset() {
  return useQuery({
    queryKey: ['ruleset'],
    queryFn: () => rulesetApi.getRuleset(),
  });
}

export function useRulesets() {
  return useQuery({
    queryKey: ['rulesets'],
    queryFn: () => rulesetApi.listRulesets(),
  });
}

export function usePublishRuleset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: RulesetPublishData) => rulesetApi.publishRuleset(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ruleset'] });
      void queryClient.invalidateQueries({ queryKey: ['rulesets'] });
    },
  });
}

export function useAuditLogsQuery(params?: { role?: string; actionType?: string; targetTable?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['audit-logs', params],
    queryFn: () => syncApi.getAuditLogs(params),
  });
}

export function useGatewayRejectionsQuery(params?: { facilityId?: string; reason?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['gateway-rejections', params],
    queryFn: () => syncApi.getGatewayRejections(params),
  });
}

export function useSmsTemplatesQuery() {
  return useQuery({
    queryKey: ['sms-templates'],
    queryFn: () => smsApi.listTemplates(),
  });
}

export function useSmsLogsQuery(params?: { patientId?: string; status?: 'QUEUED' | 'SENT_TO_GATEWAY' | 'DELIVERED' | 'FAILED' | 'BLOCKED_NO_CONSENT'; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['sms-logs', params],
    queryFn: () => smsApi.getDispatchLogs(params),
  });
}