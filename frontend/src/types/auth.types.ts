export interface User {
  id: string;
  email: string;
  role: 'ADMIN' | 'DOCTOR';
  facilityId: string;
  name: string;
  bmdcRegNo?: string;
  createdAt: string;
  updatedAt: string;
  isActive: boolean;
}

export interface Facility {
  id: string;
  name: string;
  code: string;
  district: string;
  division: string;
  facilityType: 'UHC' | 'UZHC' | 'DH' | 'MCWC' | 'CC' | 'OTHER';
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: User;
}

export interface RefreshRequest {
  refreshToken: string;
}

export interface RefreshResponse {
  accessToken: string;
  refreshToken: string;
  user: User;
}

export interface LogoutRequest {
  refreshToken: string;
}

export interface JwtPayload {
  sub: string;
  email: string;
  role: 'ADMIN' | 'DOCTOR';
  facilityId: string;
  iat: number;
  exp: number;
}