'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { patientApi } from '@/api';
import type { Patient } from '@/types';

export function usePatientClinicalView(patientId: string) {
  return useQuery({
    queryKey: ['patient-clinical', patientId],
    queryFn: () => patientApi.getPatient(patientId),
    enabled: !!patientId,
  });
}

export function useCardLookup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { deviceId: string; cborBase64: string; signature: string; payloadSha256?: string }) =>
      patientApi.verifyCard(data.deviceId, data.cborBase64, data.signature, data.payloadSha256),
    onSuccess: (result) => {
      if (result.valid && result.payload) {
        queryClient.setQueryData(['patient-by-uid', result.payload.patient_id], result.payload);
      }
    },
  });
}

export function usePatientByCardUid(cardUid: string) {
  return useQuery({
    queryKey: ['patient-by-uid', cardUid],
    queryFn: () => patientApi.getPatientByCardUid(cardUid),
    enabled: !!cardUid,
  });
}

export function usePatients(params?: { facilityId?: string; search?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['patients', params],
    queryFn: () => patientApi.listPatients(params),
  });
}

export function useCreatePatient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<Patient>) => patientApi.createPatient(data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['patients'] }),
  });
}

export function useUpdatePatient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Patient> }) => patientApi.updatePatient(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['patients'] }),
  });
}