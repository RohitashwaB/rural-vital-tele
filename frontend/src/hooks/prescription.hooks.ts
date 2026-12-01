'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { prescriptionApi } from '@/api';
import type { DrugFormulary, Prescription, PrescriptionItem } from '@/types';

export function useFormulary() {
  return useQuery({
    queryKey: ['formulary'],
    queryFn: () => prescriptionApi.getFormulary(),
    staleTime: 24 * 60 * 60 * 1000,
  });
}

export function useCreatePrescription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      patientId: string;
      encounterId?: string;
      referralId?: string;
      diagnosisId: string;
      items: Omit<PrescriptionItem, 'id'>[];
      smsNotify?: boolean;
      smsTemplateId?: string;
    }) => prescriptionApi.createPrescription(data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['patient-prescriptions', variables.patientId] });
    },
  });
}

export function usePatientPrescriptions(patientId: string) {
  return useQuery({
    queryKey: ['patient-prescriptions', patientId],
    queryFn: () => prescriptionApi.getPatientPrescriptions(patientId),
    enabled: !!patientId,
  });
}

export function usePrescription(id: string) {
  return useQuery({
    queryKey: ['prescription', id],
    queryFn: () => prescriptionApi.getPrescription(id),
    enabled: !!id,
  });
}