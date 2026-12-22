import crypto from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import { writeClinicalAudit } from '../../middleware/auditLogger';
import type { AuthenticatedUser } from '../../middleware/checkAuth';
import type {
  CreatePrescriptionInput,
  FormularyView,
  PrescriptionView,
} from './prescription.interface';

const PRESCRIPTION_INCLUDE = {
  diagnosis: true,
  items: {
    include: {
      drug: {
        select: {
          generic_name: true,
          strength_label: true,
          dosage_form: true,
        },
      },
    },
    orderBy: { item_id: 'asc' as const },
  },
};

type PrescriptionRecord = {
  prescription_id: string;
  prescription_code: string;
  diagnosis_id: string;
  patient_id: string;
  doctor_user_id: string;
  facility_id: string;
  doctor_notes: string | null;
  issued_at: Date;
  valid_until: Date;
  sync_seq: bigint;
  diagnosis: {
    encounter_id: string;
    icd10_code: string;
    diagnosis_title: string;
    clinical_notes: string | null;
    follow_up_date: Date | null;
  };
  items: Array<{
    item_id: string;
    drug_id: string;
    dosage_schedule: string;
    duration_days: number;
    route: string;
    meal_instruction: string;
    quantity_dispensed: number;
    drug: { generic_name: string; strength_label: string; dosage_form: string };
  }>;
};

function toPrescriptionView(prescription: PrescriptionRecord): PrescriptionView {
  return {
    prescriptionId: prescription.prescription_id,
    prescriptionCode: prescription.prescription_code,
    encounterId: prescription.diagnosis.encounter_id,
    diagnosisId: prescription.diagnosis_id,
    patientId: prescription.patient_id,
    doctorUserId: prescription.doctor_user_id,
    facilityId: prescription.facility_id,
    doctorNotes: prescription.doctor_notes,
    issuedAt: prescription.issued_at,
    validUntil: prescription.valid_until,
    diagnosis: {
      icd10Code: prescription.diagnosis.icd10_code,
      diagnosisTitle: prescription.diagnosis.diagnosis_title,
      clinicalNotes: prescription.diagnosis.clinical_notes,
      followUpDate: prescription.diagnosis.follow_up_date,
    },
    items: prescription.items.map((item) => ({
      itemId: item.item_id,
      drugId: item.drug_id,
      genericName: item.drug.generic_name,
      strengthLabel: item.drug.strength_label,
      dosageSchedule: item.dosage_schedule,
      durationDays: item.duration_days,
      route: item.route,
      mealInstruction: item.meal_instruction,
      quantityDispensed: item.quantity_dispensed,
    })),
    syncSeq: prescription.sync_seq.toString(),
  };
}

export function generatePrescriptionCode(): string {
  return `RX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function computeDefaultQuantity(dosageSchedule: string, durationDays: number): number {
  const dailyDose =
    dosageSchedule
      .split('+')
      .map((slot) => Number.parseInt(slot.trim(), 10))
      .filter((dose) => Number.isFinite(dose) && dose > 0)
      .reduce((a, b) => a + b, 0) || 1;
  return Math.max(1, durationDays * dailyDose);
}

function isUniqueCodeConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    JSON.stringify(error.meta?.target ?? '').includes('prescription_code')
  );
}

async function assertPrescriptionAccess(
  record: { patient_id: string; facility_id: string; doctor_user_id?: string },
  actor: AuthenticatedUser,
): Promise<void> {
  if (actor.role === 'ADMIN') return;

  if (actor.role === 'PATIENT') {
    const patient = await prisma.patient.findUnique({
      where: { patient_id: record.patient_id },
      select: { user_id: true },
    });
    if (patient?.user_id !== actor.userId) {
      throw new AppError(403, 'Patients may only access their own prescriptions');
    }
    return;
  }

  if (!actor.facilityId) throw new AppError(403, 'Staff account is not assigned to a facility');
  if (record.doctor_user_id === actor.userId) return;
  if (record.facility_id === actor.facilityId) return;

  if (actor.role === 'DOCTOR') {
    const referral = await prisma.referral.findFirst({
      where: {
        patient_id: record.patient_id,
        OR: [
          {
            to_facility_id: actor.facilityId,
            status: { in: ['OPEN', 'IN_CONSULTATION', 'REASSIGNED', 'COMPLETED'] },
          },
          { assigned_doctor_id: actor.userId },
        ],
      },
      select: { referral_id: true },
    });
    if (referral) return;
  }

  throw new AppError(403, 'Prescription is outside your facility scope');
}

export async function createPrescription(
  input: CreatePrescriptionInput,
  actor: AuthenticatedUser,
): Promise<PrescriptionView> {
  const encounter = await prisma.encounter.findUnique({
    where: { encounter_id: input.encounter_id },
    include: { referral: { select: { referral_id: true, to_facility_id: true, from_facility_id: true, assigned_doctor_id: true } } },
  });

  if (!encounter) throw new AppError(404, 'Encounter not found');

  if (actor.role === 'DOCTOR') {
    if (!actor.facilityId) throw new AppError(403, 'Doctor is not assigned to a facility');
    const allowed =
      encounter.facility_id === actor.facilityId ||
      encounter.referral?.to_facility_id === actor.facilityId ||
      encounter.referral?.from_facility_id === actor.facilityId ||
      encounter.referral?.assigned_doctor_id === actor.userId;
    if (!allowed) throw new AppError(403, 'Encounter is outside your clinical scope');
  }

  if (input.diagnosis_id) {
    const diagnosis = await prisma.diagnosis.findUnique({
      where: { diagnosis_id: input.diagnosis_id },
    });
    if (!diagnosis) throw new AppError(404, 'Diagnosis not found');
    if (diagnosis.encounter_id !== encounter.encounter_id) {
      throw new AppError(422, 'Diagnosis does not belong to the supplied encounter');
    }
  }

  const drugIds = [...new Set(input.items.map((item) => item.drug_id))];
  const drugs = await prisma.drugFormulary.findMany({
    where: { drug_id: { in: drugIds }, is_active: true },
  });
  if (drugs.length !== drugIds.length) {
    throw new AppError(422, 'One or more drugs are not present in the active formulary');
  }
  const drugMap = new Map(drugs.map((drug) => [drug.drug_id, drug]));

  const validUntil = new Date(Date.now() + (input.valid_days ?? 7) * 24 * 60 * 60 * 1000);

  let lastError: unknown;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const prescriptionCode = generatePrescriptionCode();

    try {
      const created = await prisma.$transaction(async (tx) => {
        let diagnosisId = input.diagnosis_id;

        if (!diagnosisId) {
          const diagnosis = await tx.diagnosis.create({
            data: {
              encounter_id: encounter.encounter_id,
              referral_id: encounter.referral?.referral_id ?? null,
              patient_id: encounter.patient_id,
              doctor_user_id: actor.userId,
              icd10_code: input.diagnosis!.icd10_code.toUpperCase(),
              diagnosis_title: input.diagnosis!.diagnosis_title,
              clinical_notes: input.diagnosis!.clinical_notes ?? null,
              follow_up_date: input.diagnosis!.follow_up_date ?? null,
            },
          });
          diagnosisId = diagnosis.diagnosis_id;
        }

        return tx.prescription.create({
          data: {
            diagnosis_id: diagnosisId,
            patient_id: encounter.patient_id,
            doctor_user_id: actor.userId,
            facility_id: encounter.facility_id,
            prescription_code: prescriptionCode,
            doctor_notes: input.doctor_notes ?? null,
            doctor_sig_hex: input.doctor_sig_hex ?? null,
            valid_until: validUntil,
            items: {
              create: input.items.map((item) => {
                const drug = drugMap.get(item.drug_id)!;
                const dosageSchedule = item.dosage_schedule ?? drug.default_sig_code;
                return {
                  drug_id: item.drug_id,
                  dosage_schedule: dosageSchedule,
                  duration_days: item.duration_days,
                  route: item.route ?? 'ORAL',
                  meal_instruction: item.meal_instruction ?? 'AFTER_MEAL',
                  quantity_dispensed:
                    item.quantity_dispensed ?? computeDefaultQuantity(dosageSchedule, item.duration_days),
                };
              }),
            },
          },
          include: PRESCRIPTION_INCLUDE,
        });
      });

      await writeClinicalAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionType: 'PRESCRIPTION_CREATE',
        targetSchema: 'rx_ops',
        targetTable: 'prescriptions',
        targetRecordId: created.prescription_id,
        metadata: {
          encounterId: encounter.encounter_id,
          itemCount: created.items.length,
          validUntil: validUntil.toISOString(),
        },
      });

      return toPrescriptionView(created as unknown as PrescriptionRecord);
    } catch (error) {
      lastError = error;
      if (!isUniqueCodeConflict(error) || attempt === 7) throw error;
    }
  }

  throw new AppError(500, 'Unable to allocate a unique prescription code', lastError);
}

export async function getPrescriptionById(
  prescriptionId: string,
  actor: AuthenticatedUser,
): Promise<PrescriptionView> {
  const prescription = await prisma.prescription.findUnique({
    where: { prescription_id: prescriptionId },
    include: PRESCRIPTION_INCLUDE,
  });

  if (!prescription) throw new AppError(404, 'Prescription not found');
  await assertPrescriptionAccess(prescription, actor);
  return toPrescriptionView(prescription as unknown as PrescriptionRecord);
}

export async function listPrescriptions(
  query: { patientId?: string; page: number; limit: number },
  actor: AuthenticatedUser,
): Promise<{ prescriptions: PrescriptionView[]; total: number; page: number; limit: number }> {
  let where: Prisma.PrescriptionWhereInput;

  if (query.patientId) {
    const patient = await prisma.patient.findUnique({
      where: { patient_id: query.patientId },
      select: { registered_facility_id: true },
    });
    if (!patient) throw new AppError(404, 'Patient not found');

    await assertPrescriptionAccess(
      {
        patient_id: query.patientId,
        facility_id: patient.registered_facility_id,
      },
      actor,
    );
    where = { patient_id: query.patientId };
  } else if (actor.role === 'PATIENT') {
    const patient = await prisma.patient.findUnique({
      where: { user_id: actor.userId },
      select: { patient_id: true },
    });
    if (!patient) throw new AppError(404, 'No patient profile is linked to this account');
    where = { patient_id: patient.patient_id };
  } else if (actor.role === 'ADMIN') {
    where = {};
  } else if (actor.role === 'DOCTOR') {
    if (!actor.facilityId) throw new AppError(403, 'Staff account is not assigned to a facility');
    where = {
      OR: [{ facility_id: actor.facilityId }, { doctor_user_id: actor.userId }],
    };
  } else {
    if (!actor.facilityId) throw new AppError(403, 'Staff account is not assigned to a facility');
    where = { facility_id: actor.facilityId };
  }

  const [prescriptions, total] = await prisma.$transaction([
    prisma.prescription.findMany({
      where,
      include: PRESCRIPTION_INCLUDE,
      orderBy: { issued_at: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.prescription.count({ where }),
  ]);

  return {
    prescriptions: prescriptions.map((row) =>
      toPrescriptionView(row as unknown as PrescriptionRecord),
    ),
    total,
    page: query.page,
    limit: query.limit,
  };
}

export async function listFormulary(query: {
  search?: string;
  essentialOnly?: boolean;
}): Promise<FormularyView[]> {
  const drugs = await prisma.drugFormulary.findMany({
    where: {
      is_active: true,
      ...(query.essentialOnly ? { is_essential_list: true } : {}),
      ...(query.search
        ? {
            OR: [
              { generic_name: { contains: query.search, mode: 'insensitive' } },
              { brand_example: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    orderBy: { generic_name: 'asc' },
    take: 500,
  });

  return drugs.map((drug) => ({
    drugId: drug.drug_id,
    genericName: drug.generic_name,
    brandExample: drug.brand_example,
    dosageForm: drug.dosage_form,
    strengthLabel: drug.strength_label,
    defaultSigCode: drug.default_sig_code,
    isEssentialList: drug.is_essential_list,
  }));
}
