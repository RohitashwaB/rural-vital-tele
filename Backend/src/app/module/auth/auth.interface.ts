import type { RoleName } from '../../utils/jwt';

export interface LoginInput {
  identifier: string;
  password: string;
  device_fingerprint?: string;
}

export interface RefreshInput {
  refresh_token: string;
  device_fingerprint?: string;
}

export interface UserSummary {
  userId: string;
  username: string;
  fullName: string;
  role: RoleName;
  facilityId: string | null;
  facilityName?: string | null;
  bmdcRegNo?: string | null;
}

export interface IssuedAuthTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  accessTokenExpiresIn: number;
  refreshTokenExpiresAt: string;
}

export interface LoginResult extends IssuedAuthTokens {
  user: UserSummary;
}
