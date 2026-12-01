import { apiClient } from '@/lib/apiClient';
import type { DrugFormulary, Prescription, PrescriptionItem } from '@/types';

export const prescriptionApi = {
  getFormulary: () => apiClient.get<DrugFormulary[]>('/formulary'),

  createPrescription: (data: {
    patientId: string;
    encounterId?: string;
    referralId?: string;
    diagnosisId: string;
    items: Omit<PrescriptionItem, 'id'>[];
    smsNotify?: boolean;
    smsTemplateId?: string;
  }) => apiClient.post<Prescription>('/prescriptions', data),

  getPatientPrescriptions: (patientId: string) => apiClient.get<Prescription[]>(`/patients/${patientId}/prescriptions`),

  getPrescription: (id: string) => apiClient.get<Prescription>(`/prescriptions/${id}`),
};