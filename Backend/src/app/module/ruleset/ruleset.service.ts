import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import { sha256Hex } from '../../utils/ecdsaVerifier';
import { resolveThresholds } from '../../utils/news2Engine';
import type { PublishRulesetInput, RulesetView } from './ruleset.interface';

/**
 * Deterministic JSON canonicalisation (sorted object keys, stable arrays) used
 * for the ruleset SHA-256 digest. Devices and the gateway compute the digest
 * over exactly these bytes, so ordering must never depend on insertion order.
 */
function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalize(entry)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
    .join(',')}}`;
}

export function digestThresholds(thresholds: Record<string, unknown>): string {
  return sha256Hex(canonicalize(thresholds));
}

function toRulesetView(ruleset: {
  ruleset_id: string;
  version_tag: string;
  thresholds_jsonb: unknown;
  sha256_digest: string;
  admin_signature_b64: string;
  signed_by_user_id: string;
  is_active: boolean;
  published_at: Date;
  signedBy?: { full_name: string } | null;
}): RulesetView {
  return {
    rulesetId: ruleset.ruleset_id,
    versionTag: ruleset.version_tag,
    thresholds: (ruleset.thresholds_jsonb ?? {}) as Record<string, unknown>,
    sha256Digest: ruleset.sha256_digest,
    adminSignatureB64: ruleset.admin_signature_b64,
    signedByUserId: ruleset.signed_by_user_id,
    signedByName: ruleset.signedBy?.full_name ?? null,
    isActive: ruleset.is_active,
    publishedAt: ruleset.published_at,
  };
}

export async function getActiveRuleset(): Promise<RulesetView> {
  const ruleset = await prisma.triageRuleset.findFirst({
    where: { is_active: true },
    orderBy: { published_at: 'desc' },
    include: { signedBy: { select: { full_name: true } } },
  });

  if (!ruleset) throw new AppError(404, 'No active NEWS2 ruleset has been published');
  return toRulesetView(ruleset);
}


export async function publishRuleset(
  input: PublishRulesetInput,
  adminUserId: string,
): Promise<RulesetView> {
  // Validate thresholds deeply before persisting (red > yellow, numeric ranges).
  resolveThresholds(input.thresholds);

  const digest = digestThresholds(input.thresholds);

  const existing = await prisma.triageRuleset.findUnique({
    where: { version_tag: input.version_tag },
  });
  if (existing) {
    throw new AppError(409, `Ruleset version ${input.version_tag} already exists`);
  }

  const created = await prisma.$transaction(async (tx) => {
    if (input.is_active ?? true) {
      await tx.triageRuleset.updateMany({
        where: { is_active: true },
        data: { is_active: false },
      });
    }

    return tx.triageRuleset.create({
      data: {
        version_tag: input.version_tag,
        thresholds_jsonb: input.thresholds as never,
        sha256_digest: digest,
        admin_signature_b64: input.admin_signature_b64,
        signed_by_user_id: adminUserId,
        is_active: input.is_active ?? true,
      },
      include: { signedBy: { select: { full_name: true } } },
    });
  });

  return toRulesetView(created);
}

export async function listRulesets(): Promise<RulesetView[]> {
  const rulesets = await prisma.triageRuleset.findMany({
    orderBy: { published_at: 'desc' },
    take: 50,
    include: { signedBy: { select: { full_name: true } } },
  });
  return rulesets.map(toRulesetView);
}
