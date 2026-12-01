import type { News2Thresholds } from './clinical.types';

export interface DashboardMetric {
  label: string;
  value: string | number;
  change?: number;
  trend?: 'up' | 'down' | 'neutral';
  unit?: string;
}

export interface SyncTelemetry {
  lastSyncAt: string;
  pendingMutations: number;
  failedMutations: number;
  jwksFreshness: 'FRESH' | 'STALE' | 'EXPIRED';
  formularyFreshness: 'FRESH' | 'STALE' | 'EXPIRED';
}

export interface GatewayRejectionMetric {
  timestamp: string;
  endpoint: string;
  reason: 'INVALID_SIGNATURE' | 'REVOKED_KEY' | 'EXPIRED_TIMESTAMP' | 'MALFORMED_CBOR' | 'RATE_LIMIT';
  facilityId: string;
  patientUid?: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  userRole: 'ADMIN' | 'DOCTOR';
  action: string;
  resourceType: string;
  resourceId: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  timestamp: string;
}

export interface UserProvisionData {
  email: string;
  password: string;
  role: 'ADMIN' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT';
  facilityId: string;
  name: string;
  bmdcRegNo?: string;
  phone?: string;
}

export interface DeviceEnrollData {
  kid: string;
  publicKey: JsonWebKey;
  facilityId: string;
  name: string;
}

export interface RulesetPublishData {
  thresholds: News2Thresholds;
  signedBy: string;
  signature: string;
}

export interface SmsTemplateFormData {
  type: 'REFERRAL_URGENT' | 'RX_READY' | 'APPOINTMENT_REMINDER';
  language: 'EN' | 'BN';
  content: string;
}

export interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string | number;
  roles: ('ADMIN' | 'DOCTOR')[];
}