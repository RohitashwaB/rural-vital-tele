import { apiClient } from '@/lib/apiClient';
import type { Referral, ReferralSummary } from '@/types';

export const referralApi = {
  listReferrals: (params?: {
    facilityId?: string;
    status?: string;
    priority?: string;
    page?: number;
    limit?: number;
  }) => apiClient.get<{ referrals: ReferralSummary[]; total: number }>('/referrals', { params }),

  getReferral: (id: string) => apiClient.get<Referral>(`/referrals/${id}`),

  updateReferral: (id: string, data: {
    status?: Referral['status'];
    toFacilityId?: string;
    toDoctorId?: string;
    overrideReason?: string;
  }) => apiClient.patch<Referral>(`/referrals/${id}`, data),

  resolveReferral: (id: string, data: {
    status: 'ACCEPTED' | 'REJECTED' | 'COMPLETED';
    toDoctorId?: string;
    overrideReason?: string;
  }) => apiClient.patch<Referral>(`/referrals/${id}/resolve`, data),
};