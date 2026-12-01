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

export interface SyncPushInput {
  client_device_uuid: string;
  encounters: EncounterSyncItem[];
}

export interface SyncItemResult {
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
  accepted: number;
  duplicate: number;
  retry: number;
  rejected: number;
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
  cursors: PullCursors;
  since: string;
  hasMore: boolean;
  patients: unknown[];
  cards: unknown[];
  encounters: unknown[];
  referrals: unknown[];
  prescriptions: unknown[];
}
