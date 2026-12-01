import { apiClient } from '@/lib/apiClient';
import type { Patient, VerificationResult } from '@/types';

export const patientApi = {
  listPatients: (params?: { facilityId?: string; search?: string; page?: number; limit?: number }) =>
    apiClient.get<{ patients: Patient[]; total: number }>('/patients', { params }),

  createPatient: (data: Partial<Patient>) => apiClient.post<Patient>('/patients', data),

  getPatient: (id: string) => apiClient.get<Patient>(`/patients/${id}`),

  getPatientByCardUid: (cardUid: string) => apiClient.get<Patient>('/patients', { params: { cardUid } }),

  updatePatient: (id: string, data: Partial<Patient>) => apiClient.patch<Patient>(`/patients/${id}`, data),

  updateSmsPrefs: (id: string, data: { smsConsent: boolean; preferredLanguage: 'EN' | 'BN' }) =>
    apiClient.patch<Patient>(`/patients/${id}/sms-prefs`, data),

  verifyCard: (cborBase64: string) => apiClient.post<VerificationResult>('/patients/verify-card', { cborBase64 }),
};