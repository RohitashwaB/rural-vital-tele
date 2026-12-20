import { apiClient } from '@/lib/apiClient';
import type { Patient, VerificationResult, PaginatedResponse } from '@/types';

export const patientApi = {
  listPatients: (params?: { facilityId?: string; facility_id?: string; search?: string; cardUid?: string; phone?: string; page?: number; limit?: number }) => {
    const facilityId = params?.facility_id ?? params?.facilityId;
    const query = params
      ? {
          ...(facilityId ? { facility_id: facilityId } : {}),
          ...(params.search ? { search: params.search } : {}),
          ...(params.cardUid ? { cardUid: params.cardUid } : {}),
          ...(params.phone ? { phone: params.phone } : {}),
          ...(params.page ? { page: params.page } : {}),
          ...(params.limit ? { limit: params.limit } : {}),
        }
      : undefined;
    return apiClient.get<PaginatedResponse<Patient>>('/patients', { params: query });
  },

  createPatient: (data: Partial<Patient>) => apiClient.post<Patient>('/patients', data),

  getPatient: (id: string) => apiClient.get<Patient>(`/patients/${id}`),

  getPatientByCardUid: (cardUid: string) => apiClient.get<Patient>('/patients', { params: { cardUid } }),

  updatePatient: (id: string, data: Partial<Patient>) => apiClient.patch<Patient>(`/patients/${id}`, data),

  updateSmsPrefs: (id: string, data: { smsConsent?: boolean; phoneOwnership?: 'PERSONAL' | 'SHARED_HOUSEHOLD' | 'NONE'; smsLanguage?: 'BN' | 'EN'; smsPin?: string | null; emergencyContactPhone?: string | null }) =>
    apiClient.patch<Patient>(`/patients/${id}/sms-prefs`, data),

  verifyCard: (deviceId: string, cborBase64: string, signature: string, payloadSha256?: string) =>
    apiClient.post<VerificationResult>('/verify', { device_id: deviceId, cbor_payload_b64: cborBase64, ecdsa_sig_raw_hex: signature, payload_sha256_hex: payloadSha256 }),
};