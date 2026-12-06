import { apiClient } from '@/lib/apiClient';
import type { FormularyDrug, Prescription, PaginatedResponse } from '@/types';

export const prescriptionApi = {
  getFormulary: (params?: { search?: string; essentialOnly?: boolean }) =>
    apiClient.get<FormularyDrug[]>('/formulary', { params }),

  createPrescription: (data: {
    encounterId: string;
    diagnosisId?: string;
    diagnosis?: { icd10Code: string; diagnosisTitle: string; clinicalNotes?: string; followUpDate?: string };
    items: Array<{ drugId: string; dosageSchedule?: string; durationDays: number; route?: string; mealInstruction?: string; quantityDispensed?: number }>;
    doctorNotes?: string;
    doctorSigHex?: string;
    validDays?: number;
  }) => apiClient.post<Prescription>('/prescriptions', data),

  getPrescriptions: (params?: { patientId?: string; page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<Prescription>>('/prescriptions', { params }),

  getPrescription: (id: string) => apiClient.get<Prescription>(`/prescriptions/${id}`),
};