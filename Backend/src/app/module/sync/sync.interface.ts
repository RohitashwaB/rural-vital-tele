type SyncItemStatus = 'ACCEPTED' | 'DUPLICATE' | 'REJECTED' | 'RETRY';

export type RejectionCode =
  | 'INVALID_ECDSA_SIG'
  | 'REVOKED_DEVICE'
  | 'STALE_RULESET'
  | 'CLOCK_SKEW'
  | 'SCORE_MISMATCH'
  | 'INVALID_PAYLOAD';

export interface EncounterSyncItem {
  encounter_id: string;
  device_id: string;
  cbor_payload_b64: string;
  payload_sha256_hex: string;
  ecdsa_sig_raw_hex: string;
  recorded_at_rtc: Date;
  ruleset_id: string;
}

export interface EncounterSyncItemInput {
  encounter_id?: string;
  uuid?: string;
  device_id?: string;
  cbor_payload_b64?: string;
  cbor_b64?: string;
  payload_sha256_hex?: string;
  ecdsa_sig_raw_hex?: string;
  sig_b64?: string;
  sig_hex?: string;
  recorded_at_rtc?: Date;
  ruleset_id?: string;
}

export interface SyncPushInput {
  client_device_uuid?: string;
  encounters: EncounterSyncItemInput[];
}

export interface SyncItemResult {
  uuid: string;
  encounterId: string;
  status: SyncItemStatus;
  reason?: string;
  message?: string;
  retryable?: boolean;
  tier?: string;
  news2TotalScore?: number;
  referralId?: string | null;
  duplicateOf?: string | null;
}

export interface SyncPushResult {
  batchId: string;
  submitted: number;
  counts: {
    accepted: number;
    duplicate: number;
    retry: number;
    rejected: number;
  };
  accepted: SyncItemResult[];
  duplicate: SyncItemResult[];
  retry: SyncItemResult[];
  rejected: SyncItemResult[];
  results: SyncItemResult[];
}

export interface PullQuery {
  since: bigint;
  sincePatients?: bigint;
  sinceCards?: bigint;
  sinceEncounters?: bigint;
  sinceReferrals?: bigint;
  sincePrescriptions?: bigint;
  limit: number;
  facility_id?: string;
}

interface PullCursors {
  patients: string;
  cards: string;
  encounters: string;
  referrals: string;
  prescriptions: string;
}

export interface PullResult {
  cursor: string;
  next_cursor: string;
  cursors: PullCursors;
  since: string;
  hasMore: boolean;
  patients: unknown[];
  cards: unknown[];
  encounters: unknown[];
  referrals: unknown[];
  prescriptions: unknown[];
  revoked_devices: Array<{
    device_id: string;
    hardware_serial: string;
    status: string;
    revoked_at: string | null;
  }>;
  latest_ruleset: {
    ruleset_id: string;
    version_tag: string;
    sha256_digest: string;
    published_at: string;
    thresholds: unknown;
  } | null;
  drug_formulary: Array<{
    drug_id: string;
    generic_name: string;
    brand_example: string | null;
    dosage_form: string;
    strength_label: string;
    default_sig_code: string;
    is_essential_list: boolean;
  }>;
  current_user: {
    user_id: string;
    username: string;
    full_name: string;
    role: string;
    facility_id: string | null;
    facility_name: string | null;
  };
}
