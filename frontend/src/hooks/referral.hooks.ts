'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { referralApi } from '@/api';

export function useReferralQueue(
  params?: {
    facilityId?: string;
    status?: 'OPEN' | 'IN_CONSULTATION' | 'COMPLETED' | 'REASSIGNED' | 'CANCELLED';
    tier?: 'RED' | 'YELLOW' | 'GREEN';
    facility?: string;
    assignedDoctorId?: string;
    page?: number;
    limit?: number;
  },
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ['referral-queue', params],
    queryFn: () => referralApi.listReferrals(params),
    enabled: options?.enabled ?? true,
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

export function useUpdateReferral() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: { action: 'ASSIGN' | 'REASSIGN' | 'MARK_SEEN' | 'OVERRIDE_TIER' | 'COMPLETE' | 'CANCEL'; assignedDoctorId?: string; toFacilityId?: string; effectiveTier?: 'RED' | 'YELLOW' | 'GREEN'; overrideReason?: string; reason?: string } }) =>
      referralApi.updateReferral(id, data),
    onSuccess: (_, { id }) => {
      void queryClient.invalidateQueries({ queryKey: ['referral-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['referral', id] });
      void queryClient.invalidateQueries({ queryKey: ['referrals'] });
    },
  });
}

export function useReferralCount(assignedDoctorId?: string) {
  return useQuery({
    queryKey: ['referral-count', assignedDoctorId],
    queryFn: () => referralApi.countReferrals({ assignedDoctorId }),
    enabled: !!assignedDoctorId,
  });
}