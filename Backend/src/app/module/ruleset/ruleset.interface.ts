export interface PublishRulesetInput {
  version_tag: string;
  thresholds: Record<string, unknown>;
  admin_signature_b64: string;
  is_active?: boolean;
}

export interface RulesetView {
  rulesetId: string;
  versionTag: string;
  thresholds: Record<string, unknown>;
  sha256Digest: string;
  adminSignatureB64: string;
  signedByUserId: string;
  signedByName: string | null;
  isActive: boolean;
  publishedAt: Date;
}
