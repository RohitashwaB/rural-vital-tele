import type { RoleName } from '../../utils/jwt';


export interface ListUsersQuery {
  role?: RoleName;
  facility_id?: string;
  search?: string;
  page: number;
  limit: number;
}

export interface UserView {
  userId: string;
  username: string;
  email: string | null;
  phoneE164: string;
  role: RoleName;
  facilityId: string | null;
  facilityName: string | null;
  bmdcRegNo: string | null;
  fullName: string;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface FacilityView {
  facilityId: string;
  facilityCode: string;
  name: string;
  tierLevel: string;
  upazila: string;
  district: string;
  division: string;
  latitude: number | null;
  longitude: number | null;
  isActive: boolean;
}
