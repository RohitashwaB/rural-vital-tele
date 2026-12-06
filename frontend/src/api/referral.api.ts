import { apiClient } from '@/lib/apiClient';
import type { Referral, ReferralSummary, PaginatedResponse } from '@/types';

export const referralApi = {
  listReferrals: (params?: {
    status?: 'OPEN' | 'IN_CONSULTATION' | 'COMPLETED' | 'REASSIGNED' | 'CANCELLED';
    tier?: 'RED' | 'YELLOW' | 'GREEN';
    facilityId?: string;
    facility?: string;
    assignedDoctorId?: string;
    page?: number;
    limit?: number;
  }) => apiClient.get<PaginatedResponse<ReferralSummary>>('/referrals', { params }),

  getReferral: (id: string) => apiClient.get<Referral>(`/referrals/${id}`),

  updateReferral: (id: string, data: {
    action: 'ASSIGN' | 'REASSIGN' | 'MARK_SEEN' | 'OVERRIDE_TIER' | 'COMPLETE' | 'CANCEL';
    assignedDoctorId?: string;
    effectiveTier?: 'RED' | 'YELLOW' | 'GREEN';
    overrideReason?: string;
  }) => apiClient.patch<Referral>(`/referrals/${id}`, data),
};