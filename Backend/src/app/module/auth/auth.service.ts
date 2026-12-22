import argon2 from 'argon2';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import {
  accessTokenTtlSeconds,
  createRefreshToken,
  hashToken,
  signAccessToken,
  type AuthUser,
} from '../../utils/jwt';
import type { IssuedAuthTokens, LoginInput, LoginResult, RefreshInput, UserSummary } from './auth.interface';

function toAuthUser(user: {
  user_id: string;
  role: AuthUser['role'];
  facility_id: string | null;
  username: string;
  full_name: string;
}): AuthUser {
  return {
    userId: user.user_id,
    role: user.role,
    facilityId: user.facility_id,
    username: user.username,
    fullName: user.full_name,
  };
}

async function issueTokens(
  user: AuthUser,
  deviceFingerprint: string | undefined,
): Promise<IssuedAuthTokens> {
  const accessToken = signAccessToken(user);
  const refresh = createRefreshToken();

  await prisma.refreshToken.create({
    data: {
      user_id: user.userId,
      token_hash: refresh.tokenHash,
      device_fingerprint: deviceFingerprint ?? null,
      expires_at: refresh.expiresAt,
    },
  });

  return {
    accessToken,
    refreshToken: refresh.token,
    tokenType: 'Bearer',
    accessTokenExpiresIn: accessTokenTtlSeconds(),
    refreshTokenExpiresAt: refresh.expiresAt.toISOString(),
  };
}

export async function login(input: LoginInput): Promise<LoginResult> {
  const identifier = input.identifier.trim();

  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { username: identifier },
        { phone_e164: identifier },
        { email: identifier.toLowerCase() },
      ],
    },
    include: { facility: { select: { name: true } } },
  });

  if (!user || !user.is_active) {
    throw new AppError(401, 'Invalid credentials');
  }

  const passwordValid = await argon2.verify(user.password_hash, input.password).catch(() => false);
  if (!passwordValid) {
    throw new AppError(401, 'Invalid credentials');
  }

  const tokens = await issueTokens(toAuthUser(user), input.device_fingerprint);

  await prisma.user.update({
    where: { user_id: user.user_id },
    data: { last_login_at: new Date() },
  });

  const summary: UserSummary = {
    userId: user.user_id,
    username: user.username,
    fullName: user.full_name,
    role: user.role,
    facilityId: user.facility_id,
    facilityName: user.facility?.name ?? null,
    bmdcRegNo: user.bmdc_reg_no,
  };

  return { ...tokens, user: summary };
}

export async function refreshSession(input: RefreshInput): Promise<LoginResult> {
  const tokenHash = hashToken(input.refresh_token);

  const stored = await prisma.refreshToken.findUnique({
    where: { token_hash: tokenHash },
    include: { user: { include: { facility: { select: { name: true } } } } },
  });

  if (!stored) throw new AppError(401, 'Refresh token is not recognised');

  if (stored.revoked_at) {
    // Possible token theft / replay: invalidate the whole family for this user.
    await prisma.refreshToken.updateMany({
      where: { user_id: stored.user_id, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    throw new AppError(401, 'Refresh token has been revoked');
  }

  if (stored.expires_at.getTime() <= Date.now()) {
    throw new AppError(401, 'Refresh token has expired');
  }

  if (!stored.user.is_active) {
    throw new AppError(403, 'User account is deactivated');
  }

  const user = toAuthUser(stored.user);

  const rotated = await prisma.$transaction(async (tx) => {
    const revoked = await tx.refreshToken.updateMany({
      where: { token_id: stored.token_id, revoked_at: null },
      data: { revoked_at: new Date() },
    });

    if (revoked.count === 0) {
      throw new AppError(401, 'Refresh token has already been rotated');
    }

    const accessToken = signAccessToken(user);
    const refresh = createRefreshToken();

    await tx.refreshToken.create({
      data: {
        user_id: user.userId,
        token_hash: refresh.tokenHash,
        device_fingerprint: input.device_fingerprint ?? stored.device_fingerprint,
        expires_at: refresh.expiresAt,
      },
    });

    return { accessToken, refresh };
  });

  return {
    accessToken: rotated.accessToken,
    refreshToken: rotated.refresh.token,
    tokenType: 'Bearer',
    accessTokenExpiresIn: accessTokenTtlSeconds(),
    refreshTokenExpiresAt: rotated.refresh.expiresAt.toISOString(),
    user: {
      userId: stored.user.user_id,
      username: stored.user.username,
      fullName: stored.user.full_name,
      role: stored.user.role,
      facilityId: stored.user.facility_id,
      facilityName: stored.user.facility?.name ?? null,
      bmdcRegNo: stored.user.bmdc_reg_no,
    },
  };
}

export async function logout(refreshToken: string): Promise<{ revoked: boolean }> {
  const tokenHash = hashToken(refreshToken);
  const result = await prisma.refreshToken.updateMany({
    where: { token_hash: tokenHash, revoked_at: null },
    data: { revoked_at: new Date() },
  });
  return { revoked: result.count > 0 };
}

export async function getCurrentUser(userId: string): Promise<UserSummary> {
  const user = await prisma.user.findUnique({
    where: { user_id: userId },
    include: { facility: { select: { name: true } } },
  });
  if (!user || !user.is_active) {
    throw new AppError(401, 'Account is inactive or no longer exists');
  }
  return {
    userId: user.user_id,
    username: user.username,
    fullName: user.full_name,
    role: user.role,
    facilityId: user.facility_id,
    facilityName: user.facility?.name ?? null,
    bmdcRegNo: user.bmdc_reg_no,
  };
}
