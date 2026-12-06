import { apiClient } from '@/lib/apiClient';
import type { Patient, VerificationResult, PaginatedResponse } from '@/types';

export const patientApi = {
  listPatients: (params?: { facilityId?: string; search?: string; cardUid?: string; phone?: string; page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<Patient>>('/patients', { params }),

  createPatient: (data: Partial<Patient>) => apiClient.post<Patient>('/patients', data),

  getPatient: (id: string) => apiClient.get<Patient>(`/patients/${id}`),

  getPatientByCardUid: (cardUid: string) => apiClient.get<Patient>('/patients', { params: { cardUid } }),

  updatePatient: (id: string, data: Partial<Patient>) => apiClient.patch<Patient>(`/patients/${id}`, data),

  updateSmsPrefs: (id: string, data: { smsConsent?: boolean; phoneOwnership?: 'PERSONAL' | 'SHARED_HOUSEHOLD' | 'NONE'; smsLanguage?: 'BN' | 'EN'; smsPin?: string | null; emergencyContactPhone?: string | null }) =>
    apiClient.patch<Patient>(`/patients/${id}/sms-prefs`, data),

  verifyCard: (deviceId: string, cborBase64: string, signature: string, payloadSha256?: string) =>
    apiClient.post<VerificationResult>('/verify', { device_id: deviceId, cbor_payload_b64: cborBase64, ecdsa_sig_raw_hex: signature, payload_sha256_hex: payloadSha256 }),
};