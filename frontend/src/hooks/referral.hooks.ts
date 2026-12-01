'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { referralApi } from '@/api';
import type { Referral } from '@/types';

export function useReferralQueue(params?: {
  facilityId?: string;
  status?: string;
  priority?: string;
  page?: number;
  limit?: number;
}) {
  return useQuery({
    queryKey: ['referral-queue', params],
    queryFn: () => referralApi.listReferrals(params),
    refetchInterval: 30000,
  });
}

export function useReferralDetail(id: string) {
  return useQuery({
    queryKey: ['referral', id],
    queryFn: () => referralApi.getReferral(id),
    enabled: !!id,
  });
}

export function useResolveReferral() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: { status: 'ACCEPTED' | 'REJECTED' | 'COMPLETED'; toDoctorId?: string; overrideReason?: string } }) =>
      referralApi.resolveReferral(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['referral-queue'] });
      queryClient.invalidateQueries({ queryKey: ['referral', id] });
    },
  });
}

export function useUpdateReferral() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: { status?: Referral['status']; toFacilityId?: string; toDoctorId?: string; overrideReason?: string } }) =>
      referralApi.updateReferral(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['referral-queue'] });
      queryClient.invalidateQueries({ queryKey: ['referral', id] });
    },
  });
}