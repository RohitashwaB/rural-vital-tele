import type { Request, RequestHandler } from 'express';
import { prisma } from '../lib/prisma';

export interface ClinicalAuditEntry {
  actorUserId: string;
  actorRole: string;
  actionType: string;
  targetSchema: string;
  targetTable: string;
  targetRecordId: string;
  metadata?: Record<string, unknown> | null;
}

export async function writeClinicalAudit(entry: ClinicalAuditEntry): Promise<void> {
  try {
    await prisma.clinicalAuditLog.create({
      data: {
        actor_user_id: entry.actorUserId,
        actor_role: entry.actorRole,
        action_type: entry.actionType,
        target_schema: entry.targetSchema,
        target_table: entry.targetTable,
        target_record_id: entry.targetRecordId,
        metadata_jsonb: (entry.metadata ?? null) as never,
      },
    });
  } catch (error) {
    // Audit failures must never break clinical operations; surface them loudly.
    console.error('[audit] failed to persist clinical audit log', error);
  }
}

function resolveTargetRecordId(req: Request): string {
  const params = req.params as Record<string, string | undefined>;
  const body = (req.body ?? {}) as Record<string, unknown>;

  const candidates = [
    params.id,
    params.patientId,
    params.encounterId,
    params.referralId,
    params.prescriptionId,
    body.patient_id,
    body.encounter_id,
    body.referral_id,
    body.prescription_id,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate.slice(0, 64);
  }
  return 'unresolved';
}

/**
 * Express middleware that writes a confidentiality audit record for successful
 * sensitive reads/writes. Metadata deliberately excludes PHI payloads.
 */
export const auditLogger = (
  actionType: string,
  targetSchema: string,
  targetTable: string,
): RequestHandler => {
  return (req, res, next) => {
    res.on('finish', () => {
      if (!req.user || res.statusCode >= 400) return;

      void writeClinicalAudit({
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        actionType,
        targetSchema,
        targetTable,
        targetRecordId: resolveTargetRecordId(req),
        metadata: {
          method: req.method,
          path: req.originalUrl.split('?')[0],
          ip: req.ip ?? null,
          statusCode: res.statusCode,
        },
      });
    });

    next();
  };
};
