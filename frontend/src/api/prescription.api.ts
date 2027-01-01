import { apiClient, ApiError } from '../lib/apiClient';
import { cacheFormulary, getCachedFormulary } from '../lib/offlineJwksCache';
import type { FormularyDrug, Prescription } from '@/types';

export const prescriptionApi = {
  getFormulary: async (
    params?: { search?: string; essentialOnly?: boolean },
    cacheDeps?: {
      cache?: (drugs: FormularyDrug[]) => Promise<void>;
      getCached?: () => Promise<FormularyDrug[] | null>;
    },
  ): Promise<FormularyDrug[]> => {
    const saveCache = cacheDeps?.cache ?? cacheFormulary;
    const readCache = cacheDeps?.getCached ?? getCachedFormulary;
    const isFiltered = Boolean(params?.search || params?.essentialOnly);

    try {
      const data = await apiClient.get<FormularyDrug[]>('/formulary', { params });
      if (!isFiltered) {
        await saveCache(data).catch(() => undefined);
      }
      return data;
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        throw err;
      }
      const cached = await readCache().catch(() => null);
      if (!cached || cached.length === 0) {
        throw err;
      }
      const q = params?.search?.trim().toLowerCase();
      return cached.filter((drug) => {
        if (params?.essentialOnly && !drug.isEssentialList) return false;
        if (!q) return true;
        return (
          drug.genericName.toLowerCase().includes(q) ||
          drug.name.toLowerCase().includes(q) ||
          (drug.brandExample ?? '').toLowerCase().includes(q)
        );
      });
    }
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
    apiClient.getPaginated<Prescription>('/prescriptions', { params }),

  getPrescription: (id: string) => apiClient.get<Prescription>(`/prescriptions/${id}`),
};