export interface User {
  userId: string;
  username: string;
  fullName: string;
  role: 'ADMIN' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT';
  facilityId: string | null;
  facilityName: string | null;
  bmdcRegNo: string | null;
  email?: string;
  phoneE164?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Facility {
  facilityId: string;
  facilityCode: string;
  name: string;
  tierLevel: 'VILLAGE_CC' | 'UNION_SUBCENTRE' | 'UPAZILA_UHC' | 'DISTRICT_HOSPITAL';
  upazila: string;
  district: string;
  division: string;
  latitude: number | null;
  longitude: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  syncSeq: string;
}

export interface LoginRequest {
  identifier?: string;
  username?: string;
  password: string;
  device_fingerprint?: string;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  accessTokenExpiresIn: number;
  refreshTokenExpiresAt: string;
  user: User;
  access_token: string;
  refresh_token: string;
  role: 'ADMIN' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT';
}

export interface RefreshRequest {
  refresh_token: string;
  device_fingerprint?: string;
}

export interface RefreshResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  accessTokenExpiresIn: number;
  refreshTokenExpiresAt: string;
  user: User;
  access_token: string;
  refresh_token: string;
  role: 'ADMIN' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT';
}

export interface LogoutRequest {
  refresh_token: string;
}

export interface LogoutResponse {
  revoked: boolean;
}

export interface JwtPayload {
  sub: string;
  userId: string;
  role: 'ADMIN' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT';
  facilityId: string;
  username: string;
  fullName: string;
  iat: number;
  exp: number;
  iss: string;
  aud: string;
  jti: string;
}