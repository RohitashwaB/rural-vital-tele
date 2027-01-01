import { apiClient } from '../lib/apiClient';
import type { Referral, ReferralSummary } from '@/types';

export const referralApi = {
  listReferrals: (params?: {
    status?: 'OPEN' | 'IN_CONSULTATION' | 'COMPLETED' | 'REASSIGNED' | 'CANCELLED';
    tier?: 'RED' | 'YELLOW' | 'GREEN';
    facilityId?: string;
    facility?: string;
    assignedDoctorId?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = params
      ? {
          ...(params.status ? { status: params.status } : {}),
          ...(params.tier ? { tier: params.tier } : {}),
          ...(params.facilityId ? { facility_id: params.facilityId } : {}),
          ...(params.facility ? { facility: params.facility } : {}),
          ...(params.assignedDoctorId ? { assigned_doctor_id: params.assignedDoctorId } : {}),
          ...(params.page !== undefined ? { page: params.page } : {}),
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
        }
      : undefined;
    return apiClient.getPaginated<ReferralSummary>('/referrals', { params: query });
  },

  getReferral: (id: string) => apiClient.get<Referral>(`/referrals/${id}`),

  updateReferral: (id: string, data: {
    action: 'ASSIGN' | 'REASSIGN' | 'MARK_SEEN' | 'OVERRIDE_TIER' | 'COMPLETE' | 'CANCEL';
    assignedDoctorId?: string;
    toFacilityId?: string;
    effectiveTier?: 'RED' | 'YELLOW' | 'GREEN';
    overrideReason?: string;
    reason?: string;
  }) => apiClient.patch<Referral>(`/referrals/${id}`, {
    action: data.action,
    assigned_doctor_id: data.assignedDoctorId,
    to_facility_id: data.toFacilityId,
    reason: data.reason ?? data.overrideReason,
    effective_tier: data.effectiveTier,
    override_reason: data.overrideReason,
  }),

  countReferrals: (params?: { assignedDoctorId?: string }) =>
    apiClient.get<{ count: number }>('/referrals/count', {
      params: params?.assignedDoctorId ? { assigned_doctor_id: params.assignedDoctorId } : undefined,
    }),
};