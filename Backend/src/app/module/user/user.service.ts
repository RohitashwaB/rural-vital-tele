import argon2 from 'argon2';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import type { CreateUserBody, UpdateUserInput } from './user.validation';
import type { AuthenticatedUser } from '../../middleware/checkAuth';
import type { FacilityView, ListUsersQuery, UserView } from './user.interface';

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

export async function findFacilityOrThrow(facilityId: string): Promise<FacilityView> {
  const facility = await prisma.facility.findUnique({ where: { facility_id: facilityId } });
  if (!facility || !facility.is_active) {
    throw new AppError(404, 'Facility not found or inactive');
  }
  return {
    facilityId: facility.facility_id,
    facilityCode: facility.facility_code,
    name: facility.name,
    tierLevel: facility.tier_level,
    upazila: facility.upazila,
    district: facility.district,
    division: facility.division,
    latitude: facility.latitude,
    longitude: facility.longitude,
    isActive: facility.is_active,
  };
}

function toUserView(user: {
  user_id: string;
  username: string;
  email: string | null;
  phone_e164: string;
  role: UserView['role'];
  facility_id: string | null;
  bmdc_reg_no: string | null;
  full_name: string;
  is_active: boolean;
  last_login_at: Date | null;
  created_at: Date;
  facility?: { name: string } | null;
}): UserView {
  return {
    userId: user.user_id,
    username: user.username,
    email: user.email,
    phoneE164: user.phone_e164,
    role: user.role,
    facilityId: user.facility_id,
    facilityName: user.facility?.name ?? null,
    bmdcRegNo: user.bmdc_reg_no,
    fullName: user.full_name,
    isActive: user.is_active,
    lastLoginAt: user.last_login_at,
    createdAt: user.created_at,
  };
}

export async function createUser(input: CreateUserBody): Promise<UserView> {
  if (input.role === 'DOCTOR' && !input.bmdc_reg_no) {
    throw new AppError(422, 'bmdc_reg_no is required for DOCTOR accounts');
  }

  if (input.facility_id) {
    await findFacilityOrThrow(input.facility_id);
  } else if (input.role !== 'PATIENT') {
    throw new AppError(422, 'facility_id is required for staff accounts');
  }

  const passwordHash = await hashPassword(input.password);

  const created = await prisma.user.create({
    data: {
      username: input.username,
      email: input.email ? input.email.toLowerCase() : null,
      phone_e164: input.phone_e164,
      password_hash: passwordHash,
      role: input.role,
      facility_id: input.facility_id ?? null,
      bmdc_reg_no: input.role === 'DOCTOR' ? (input.bmdc_reg_no ?? null) : null,
      full_name: input.full_name,
      is_active: input.is_active ?? true,
    },
    include: { facility: { select: { name: true } } },
  });

  return toUserView(created);
}

export async function listUsers(
  query: ListUsersQuery,
  actor?: AuthenticatedUser,
): Promise<{
  users: UserView[];
  total: number;
  page: number;
  limit: number;
}> {
  const where: Record<string, unknown> = {
    ...(query.role ? { role: query.role } : {}),
    ...(query.facility_id ? { facility_id: query.facility_id } : {}),
    ...(query.search
      ? {
          OR: [
            { full_name: { contains: query.search, mode: 'insensitive' as const } },
            { username: { contains: query.search, mode: 'insensitive' as const } },
            { phone_e164: { contains: query.search } },
          ],
        }
      : {}),
  };

  // Authenticated doctors may only browse active doctor accounts (for the
  // referral reassignment doctor picker). Admins see everything requested.
  if (actor && actor.role === 'DOCTOR') {
    where.role = 'DOCTOR';
    where.is_active = true;
  }

  const [users, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      include: { facility: { select: { name: true } } },
      orderBy: { created_at: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.user.count({ where }),
  ]);

  return {
    users: users.map(toUserView),
    total,
    page: query.page,
    limit: query.limit,
  };
}

export async function listFacilities(): Promise<FacilityView[]> {
  const facilities = await prisma.facility.findMany({
    where: { is_active: true },
    orderBy: [{ tier_level: 'asc' }, { district: 'asc' }, { name: 'asc' }],
  });

  return facilities.map((facility) => ({
    facilityId: facility.facility_id,
    facilityCode: facility.facility_code,
    name: facility.name,
    tierLevel: facility.tier_level,
    upazila: facility.upazila,
    district: facility.district,
    division: facility.division,
    latitude: facility.latitude,
    longitude: facility.longitude,
    isActive: facility.is_active,
  }));
}

export async function toggleUserStatus(
  userId: string,
  isActive: boolean,
  actor: AuthenticatedUser,
): Promise<UserView> {
  if (actor.userId === userId) {
    throw new AppError(403, 'You cannot deactivate your own account');
  }

  const target = await prisma.user.findUnique({ where: { user_id: userId } });
  if (!target) {
    throw new AppError(404, 'User not found');
  }

  const actionType = isActive ? 'USER_REACTIVATED' : 'USER_DEACTIVATED';

  const updated = await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { user_id: userId },
      data: { is_active: isActive },
      include: { facility: { select: { name: true } } },
    });

    await tx.clinicalAuditLog.create({
      data: {
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action_type: actionType,
        target_schema: 'auth_sec',
        target_table: 'users',
        target_record_id: userId,
        metadata_jsonb: {
          previous_is_active: target.is_active,
          new_is_active: isActive,
          changed_by: actor.username,
          transferred_device_count: movedDeviceCount,
          detached_device_count: detachedDeviceCount,
        } as never,
      },
    });

    return user;
  });

  return toUserView(updated);
}

export async function updateUser(
  userId: string,
  input: UpdateUserInput,
  actor: AuthenticatedUser,
): Promise<UserView> {
  const target = await prisma.user.findUnique({ where: { user_id: userId } });
  if (!target) {
    throw new AppError(404, 'User not found');
  }

  if (input.facility_id !== undefined && input.facility_id !== null) {
    await findFacilityOrThrow(input.facility_id);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { user_id: userId },
      data: input.facility_id !== undefined ? { facility_id: input.facility_id } : {},
      include: { facility: { select: { name: true } } },
    });

    const transferDevices = input.transfer_devices ?? true;
    let movedDeviceCount = 0;
    let detachedDeviceCount = 0;
    if (input.facility_id !== undefined && input.facility_id !== null) {
      if (transferDevices) {
        const res = await tx.edgeDevice.updateMany({
          where: {
            assigned_chw_id: userId,
            status: { not: 'REVOKED' },
            assigned_facility_id: { not: input.facility_id },
          },
          data: { assigned_facility_id: input.facility_id },
        });
        movedDeviceCount = res.count;
      } else {
        const res = await tx.edgeDevice.updateMany({
          where: {
            assigned_chw_id: userId,
            status: { not: 'REVOKED' },
            assigned_facility_id: { not: input.facility_id },
          },
          data: { assigned_chw_id: null },
        });
        detachedDeviceCount = res.count;
      }
    }

    await tx.clinicalAuditLog.create({
      data: {
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action_type: 'USER_FACILITY_REASSIGNED',
        target_schema: 'auth_sec',
        target_table: 'users',
        target_record_id: userId,
        metadata_jsonb: {
          previous_facility_id: target.facility_id,
          new_facility_id: input.facility_id ?? target.facility_id,
          changed_by: actor.username,
          transferred_device_count: movedDeviceCount,
          detached_device_count: detachedDeviceCount,
        } as never,
      },
    });

    return user;
  });

  return toUserView(updated);
}
