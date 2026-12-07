import { apiClient } from '@/lib/apiClient';
import type { FormularyDrug, Prescription, PaginatedResponse } from '@/types';
import { cacheFormulary, type DrugFormulary } from '@/lib/offlineJwksCache';

export const prescriptionApi = {
  getFormulary: async (params?: { search?: string; essentialOnly?: boolean }) => {
    const data = await apiClient.get<FormularyDrug[]>('/formulary', { params });
    await cacheFormulary(data as unknown as DrugFormulary[]);
    return data;
  },

  createPrescription: (data: {
    encounterId: string;
    diagnosisId?: string;
    diagnosis?: { icd10Code: string; diagnosisTitle: string; clinicalNotes?: string; followUpDate?: string };
    items: Array<{ drugId: string; dosageSchedule?: string; durationDays: number; route?: string; mealInstruction?: string; quantityDispensed?: number }>;
    doctorNotes?: string;
    doctorSigHex?: string;
    validDays?: number;
  }) => apiClient.post<Prescription>('/prescriptions', {
    encounter_id: data.encounterId,
    diagnosis_id: data.diagnosisId,
    diagnosis: data.diagnosis ? {
      icd10_code: data.diagnosis.icd10Code,
      diagnosis_title: data.diagnosis.diagnosisTitle,
      clinical_notes: data.diagnosis.clinicalNotes,
      follow_up_date: data.diagnosis.followUpDate,
    } : undefined,
    items: data.items.map((item) => ({
      drug_id: item.drugId,
      dosage_schedule: item.dosageSchedule,
      duration_days: item.durationDays,
      route: item.route,
      meal_instruction: item.mealInstruction,
      quantity_dispensed: item.quantityDispensed,
    })),
    doctor_notes: data.doctorNotes,
    doctor_sig_hex: data.doctorSigHex,
    valid_days: data.validDays,
  }),

  getPrescriptions: (params?: { patientId?: string; page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<Prescription>>('/prescriptions', { params }),

  getPrescription: (id: string) => apiClient.get<Prescription>(`/prescriptions/${id}`),
};