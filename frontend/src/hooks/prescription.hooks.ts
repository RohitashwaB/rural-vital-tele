'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { prescriptionApi } from '@/api';

export function useFormulary(params?: { search?: string; essentialOnly?: boolean }) {
  return useQuery({
    queryKey: ['formulary', params],
    queryFn: () => prescriptionApi.getFormulary(params),
    staleTime: 24 * 60 * 60 * 1000,
  });
}

export function useCreatePrescription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      encounterId: string;
      diagnosisId?: string;
      diagnosis?: { icd10Code: string; diagnosisTitle: string; clinicalNotes?: string; followUpDate?: string };
      items: Array<{ drugId: string; dosageSchedule?: string; durationDays: number; route?: string; mealInstruction?: string; quantityDispensed?: number }>;
      doctorNotes?: string;
      doctorSigHex?: string;
      validDays?: number;
    }) => prescriptionApi.createPrescription(data),
    onSuccess: (_, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['patient-prescriptions', variables.encounterId] });
    },
  });
}

export function usePatientPrescriptions(params?: { patientId?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['patient-prescriptions', params],
    queryFn: () => prescriptionApi.getPrescriptions(params),
    enabled: !!params?.patientId,
  });
}

export function usePrescription(id: string) {
  return useQuery({
    queryKey: ['prescription', id],
    queryFn: () => prescriptionApi.getPrescription(id),
    enabled: !!id,
  });
}