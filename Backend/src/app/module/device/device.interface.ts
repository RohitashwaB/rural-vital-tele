import type { PublicJwk } from '../../utils/ecdsaVerifier';

export interface EnrollDeviceInput {
  hardware_serial: string;
  assigned_facility_id: string;
  assigned_chw_id?: string;
  public_key_pem: string;
  firmware_version: string;
}

export interface DeviceView {
  deviceId: string;
  hardwareSerial: string;
  assignedFacilityId: string;
  assignedChwId: string | null;
  firmwareVersion: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  enrolledAt: Date;
  revokedAt: Date | null;
  revocationReason: string | null;
  jwkThumbprint: string | null;
}

export interface JwksResponse {
  keys: PublicJwk[];
  revoked_kids: string[];
}
