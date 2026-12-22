import { prisma, disconnectPrisma } from '../src/app/lib/prisma';
import type { BpSource, Facility, Patient, Prisma, User } from '../src/generated/prisma/client';

const RED_ENCOUNTER_ID = '11111111-1111-4111-8111-111111111111';
const RED_VITAL_ID = '22222222-2222-4222-8222-222222222222';
const RED_NEWS2_ID = '33333333-3333-4333-8333-333333333333';
const RED_REFERRAL_ID = '44444444-4444-4444-8444-444444444444';

const YELLOW_ENCOUNTER_ID = '55555555-5555-4555-8555-555555555555';
const YELLOW_VITAL_ID = '66666666-6666-4666-8666-666666666666';
const YELLOW_NEWS2_ID = '77777777-7777-4777-8777-777777777777';
const YELLOW_REFERRAL_ID = '88888888-8888-4888-8888-888888888888';

// GREEN encounter/referral rows (smoke test, idempotent via upsert)
const GREEN_ENCOUNTER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GREEN_VITAL_ID = 'aaabbbcc-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GREEN_NEWS2_ID = 'aaadddee-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GREEN_REFERRAL_ID = 'aaaaf123-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const GREEN2_ENCOUNTER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GREEN2_VITAL_ID = 'bbbcccdd-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GREEN2_NEWS2_ID = 'bbbeeeff-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GREEN2_REFERRAL_ID = 'bbbbf456-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const DR_AYESHA_EMAIL = 'dr.ayesha@ruralvital.health';
const DR_AYESHA_PASSWORD = 'Doctor@12345';
const DR_AYESHA_USER_ID = 'c3a3b4d5-e6f7-4819-9a01-b2c3d4e5f6a7';

async function getExistingData() {
  const facilities = await prisma.facility.findMany();
  const users = await prisma.user.findMany();
  const drugs = await prisma.drugFormulary.findMany();
  
  const village = facilities.find(f => f.tier_level === 'VILLAGE_CC')!;
  const uhc = facilities.find(f => f.tier_level === 'UPAZILA_UHC')!;
  const district = facilities.find(f => f.tier_level === 'DISTRICT_HOSPITAL')!;
  const usc = facilities.find(f => f.tier_level === 'UNION_SUBCENTRE')!;
  
  const admin = users.find(u => u.role === 'ADMIN')!;
  const doctor = users.find(u => u.role === 'DOCTOR')!;
  const chw = users.find(u => u.role === 'CAREGIVER')!;
  const patientUser = users.find(u => u.role === 'PATIENT')!;
  
  return { facilities: { village, uhc, district, usc }, users: { admin, doctor, chw, patientUser }, drugs };
}

type SeedFacilities = { village: Facility; uhc: Facility; district: Facility; usc: Facility };
type SeedUsers = { admin: User; doctor: User; chw: User; patientUser: User };
type SeedReferrals = {
  redEncounter: { encounter_id: string };
  redReferral: { referral_id: string };
  yellowEncounter: { encounter_id: string };
  yellowReferral: { referral_id: string };
  greenReferral: { referral_id: string };
  green2Referral: { referral_id: string };
};

async function seedSmokePatients(users: SeedUsers, facilities: SeedFacilities): Promise<Patient[]> {
  const patients: Prisma.PatientUncheckedCreateInput[] = [
    {
      patient_id: '22222222-2222-4222-8222-222222222222',
      full_name: 'Abdul Karim',
      date_of_birth: new Date('1965-03-15T00:00:00.000Z'),
      sex: 'MALE',
      blood_group: 'O_POS',
      phone_e164: '+8801712345601',
      village_name: 'Char Rajibpur',
      upazila: 'Char Rajibpur',
      emergency_contact_phone: '+8801712345602',
      sms_consent: true,
      phone_ownership: 'PERSONAL',
      sms_language: 'BN',
      registered_by_user_id: users.admin.user_id,
      registered_facility_id: facilities.uhc.facility_id,
    },
    {
      patient_id: '33333333-3333-4333-8333-333333333333',
      full_name: 'Fatema Begum',
      date_of_birth: new Date('1972-08-22T00:00:00.000Z'),
      sex: 'FEMALE',
      blood_group: 'A_POS',
      phone_e164: '+8801712345603',
      village_name: 'Char Rajibpur',
      upazila: 'Char Rajibpur',
      emergency_contact_phone: '+8801712345604',
      sms_consent: true,
      phone_ownership: 'PERSONAL',
      sms_language: 'BN',
      registered_by_user_id: users.admin.user_id,
      registered_facility_id: facilities.village.facility_id,
    },
    {
      patient_id: '44444444-4444-4444-8444-444444444444',
      full_name: 'Mohammad Ali',
      date_of_birth: new Date('1958-11-30T00:00:00.000Z'),
      sex: 'MALE',
      blood_group: 'B_NEG',
      phone_e164: '+8801712345605',
      village_name: 'Char Rajibpur',
      upazila: 'Char Rajibpur',
      emergency_contact_phone: '+8801712345606',
      sms_consent: true,
      phone_ownership: 'SHARED_HOUSEHOLD',
      sms_language: 'BN',
      registered_by_user_id: users.admin.user_id,
      registered_facility_id: facilities.village.facility_id,
    },
    {
      patient_id: '55555555-5555-4555-8555-555555555555',
      full_name: 'Shahana Akter',
      date_of_birth: new Date('1995-01-18T00:00:00.000Z'),
      sex: 'FEMALE',
      blood_group: 'AB_POS',
      phone_e164: '+8801712345607',
      village_name: 'Char Rajibpur',
      upazila: 'Char Rajibpur',
      emergency_contact_phone: '+8801712345608',
      sms_consent: false,
      phone_ownership: 'PERSONAL',
      sms_language: 'BN',
      registered_by_user_id: users.admin.user_id,
      registered_facility_id: facilities.uhc.facility_id,
    },
  ];

  const createdPatients = [];
  for (const patient of patients) {
    const p = await prisma.patient.upsert({
      where: { patient_id: patient.patient_id },
      update: {},
      create: patient,
    });
    createdPatients.push(p);
    
    // Add patient cards for each
    const cardId = `04A1B2C3D4E5F${String(patients.indexOf(patient) + 7).padStart(1, '0')}`;
    await prisma.patientCard.upsert({
      where: { nfc_uid_hex: cardId },
      update: {},
      create: {
        patient_id: p.patient_id,
        nfc_uid_hex: cardId,
        qr_serial_code: `RVT-QR-000${patients.indexOf(patient) + 7}`,
        card_status: 'ACTIVE',
        issued_by_user_id: users.admin.user_id,
      },
    });
  }
  
  return createdPatients;
}

async function seedEncountersAndReferrals(
  users: SeedUsers,
  facilities: SeedFacilities,
  patients: Patient[],
  uhcDoctor: User | undefined,
  villageDoctor: User | undefined,
  ayesha: User | undefined,
): Promise<SeedReferrals> {
  const { uhc, village } = facilities;
  const { chw } = users;

  // Find patient IDs
  const karim = patients.find((p) => p.full_name === 'Abdul Karim')!;
  const fatema = patients.find((p) => p.full_name === 'Fatema Begum')!;
  const mohammad = patients.find((p) => p.full_name === 'Mohammad Ali')!;
  const shahana = patients.find((p) => p.full_name === 'Shahana Akter')!;

  const edgeDevice = await prisma.edgeDevice.upsert({
    where: { hardware_serial: 'SMOKE-DEVICE-001' },
    update: {},
    create: {
      hardware_serial: 'SMOKE-DEVICE-001',
      assigned_facility_id: village.facility_id,
      assigned_chw_id: chw.user_id,
      public_key_pem: '-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA\n-----END PUBLIC KEY-----',
      public_key_jwk: {},
      firmware_version: '1.0.0',
      status: 'ACTIVE',
    },
  });
  const device = edgeDevice.device_id;
  const ruleset = (await prisma.triageRuleset.findFirst({ where: { is_active: true } }))!.ruleset_id;
  const karimCard = (await prisma.patientCard.findFirst({ where: { patient_id: karim.patient_id } }))!;
  const fatemaCard = (await prisma.patientCard.findFirst({ where: { patient_id: fatema.patient_id } }))!;
  const mohammadCard = (await prisma.patientCard.findFirst({ where: { patient_id: mohammad.patient_id } }))!;
  const shahanaCard = (await prisma.patientCard.findFirst({ where: { patient_id: shahana.patient_id } }))!;

  console.log('[smoke-seed] device_id:', device);
  console.log('[smoke-seed] ruleset:', ruleset);

  const now = Date.now();

  function createEncounter(id: string, patientId: string, cardId: string, facilityId: string, tier: 'RED' | 'YELLOW' | 'GREEN', score: number, triggered: string[]) {
    return prisma.encounter.upsert({
      where: { encounter_id: id },
      update: {
        triage_tier: tier,
        news2_total_score: score,
        triggered_params: triggered,
        facility_id: facilityId,
      },
      create: {
        encounter_id: id,
        patient_id: patientId,
        card_id: cardId,
        device_id: device,
        chw_user_id: chw.user_id,
        facility_id: facilityId,
        ruleset_id: ruleset,
        recorded_at_rtc: new Date(now),
        news2_total_score: score,
        triage_tier: tier,
        triggered_params: triggered,
        cbor_payload_b64: '',
        payload_sha256_hex: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        ecdsa_sig_raw_hex: '0000000000000000000000000000000000000000000000000000000000000000',
        signature_verified: true,
      },
    });
  }

  function createVitals(id: string, encounterId: string, vitals: { spo2_pct: number; heart_rate_bpm: number; body_temp_c: number; systolic_bp_mmhg: number; diastolic_bp_mmhg: number; bp_source: BpSource; signal_quality_idx: number }) {
    return prisma.encounterVitals.upsert({
      where: { encounter_id: encounterId },
      update: vitals,
      create: {
        vital_id: id,
        encounter_id: encounterId,
        measured_at: new Date(now),
        ...vitals,
      },
    });
  }

  function createNews2(id: string, encounterId: string, input: { respiratory_rate_bpm: number; supplemental_oxygen: boolean; consciousness_acvpu: 'ALERT' | 'CONFUSION' | 'VOICE' | 'PAIN' | 'UNRESPONSIVE'; resp_subscore: number; spo2_subscore: number; temp_subscore: number; sbp_subscore: number; hr_subscore: number; acvpu_subscore: number; o2_subscore: number }) {
    return prisma.encounterNews2Input.upsert({
      where: { encounter_id: encounterId },
      update: input,
      create: {
        news2_input_id: id,
        encounter_id: encounterId,
        ...input,
      },
    });
  }

  function createReferral(id: string, encounterId: string, patientId: string, fromFacilityId: string, toFacilityId: string, assignedDoctorId: string | null, tier: 'RED' | 'YELLOW' | 'GREEN') {
    return prisma.referral.upsert({
      where: { referral_id: id },
      update: {
        status: 'OPEN',
        effective_tier: tier,
        initial_tier: tier,
        assigned_doctor_id: assignedDoctorId,
        seen_at: null,
        resolved_at: null,
      },
      create: {
        referral_id: id,
        encounter_id: encounterId,
        patient_id: patientId,
        from_facility_id: fromFacilityId,
        to_facility_id: toFacilityId,
        assigned_doctor_id: assignedDoctorId,
        initial_tier: tier,
        effective_tier: tier,
        status: 'OPEN',
        referred_at: new Date(now),
      },
    });
  }

  // RED encounter/referral: Karim at Village CC, referred UP to UHC (critical)
  await createEncounter(RED_ENCOUNTER_ID, karim.patient_id, karimCard.card_id, village.facility_id, 'RED', 9, ['spo2']);
  await createVitals(RED_VITAL_ID, RED_ENCOUNTER_ID, {
    spo2_pct: 85, heart_rate_bpm: 125, body_temp_c: 38.5,
    systolic_bp_mmhg: 85, diastolic_bp_mmhg: 55,
    bp_source: 'BLE_GATT_0x1810', signal_quality_idx: 85,
  });
  await createNews2(RED_NEWS2_ID, RED_ENCOUNTER_ID, {
    respiratory_rate_bpm: 28, supplemental_oxygen: true, consciousness_acvpu: 'VOICE',
    resp_subscore: 3, spo2_subscore: 3, temp_subscore: 1,
    sbp_subscore: 2, hr_subscore: 2, acvpu_subscore: 3, o2_subscore: 1,
  });
  await createReferral(RED_REFERRAL_ID, RED_ENCOUNTER_ID, karim.patient_id, village.facility_id, uhc.facility_id, uhcDoctor?.user_id ?? null, 'RED');

  // YELLOW encounter/referral: Fatema at UHC, referred DOWN to Village CC
  await createEncounter(YELLOW_ENCOUNTER_ID, fatema.patient_id, fatemaCard.card_id, uhc.facility_id, 'YELLOW', 5, ['spo2_pct', 'respiratory_rate_bpm']);
  await createVitals(YELLOW_VITAL_ID, YELLOW_ENCOUNTER_ID, {
    spo2_pct: 92, heart_rate_bpm: 95, body_temp_c: 37.8,
    systolic_bp_mmhg: 130, diastolic_bp_mmhg: 85,
    bp_source: 'MANUAL_CUFF_ENTRY', signal_quality_idx: 78,
  });
  await createNews2(YELLOW_NEWS2_ID, YELLOW_ENCOUNTER_ID, {
    respiratory_rate_bpm: 22, supplemental_oxygen: false, consciousness_acvpu: 'ALERT',
    resp_subscore: 2, spo2_subscore: 2, temp_subscore: 1,
    sbp_subscore: 0, hr_subscore: 0, acvpu_subscore: 0, o2_subscore: 0,
  });
  await createReferral(YELLOW_REFERRAL_ID, YELLOW_ENCOUNTER_ID, fatema.patient_id, uhc.facility_id, village.facility_id, villageDoctor?.user_id ?? null, 'YELLOW');

  // GREEN encounter/referral: Mohammad Ali at Village CC, referred to UHC
  await createEncounter(GREEN_ENCOUNTER_ID, mohammad.patient_id, mohammadCard.card_id, village.facility_id, 'GREEN', 2, []);
  await createVitals(GREEN_VITAL_ID, GREEN_ENCOUNTER_ID, {
    spo2_pct: 97, heart_rate_bpm: 78, body_temp_c: 36.8,
    systolic_bp_mmhg: 118, diastolic_bp_mmhg: 76,
    bp_source: 'MANUAL_CUFF_ENTRY', signal_quality_idx: 92,
  });
  await createNews2(GREEN_NEWS2_ID, GREEN_ENCOUNTER_ID, {
    respiratory_rate_bpm: 16, supplemental_oxygen: false, consciousness_acvpu: 'ALERT',
    resp_subscore: 0, spo2_subscore: 0, temp_subscore: 0,
    sbp_subscore: 0, hr_subscore: 0, acvpu_subscore: 0, o2_subscore: 0,
  });
  await createReferral(GREEN_REFERRAL_ID, GREEN_ENCOUNTER_ID, mohammad.patient_id, village.facility_id, uhc.facility_id, ayesha?.user_id ?? uhcDoctor?.user_id ?? null, 'GREEN');

  // GREEN encounter/referral: Shahana at UHC, referred to Village CC
  await createEncounter(GREEN2_ENCOUNTER_ID, shahana.patient_id, shahanaCard.card_id, uhc.facility_id, 'GREEN', 3, []);
  await createVitals(GREEN2_VITAL_ID, GREEN2_ENCOUNTER_ID, {
    spo2_pct: 95, heart_rate_bpm: 82, body_temp_c: 37.0,
    systolic_bp_mmhg: 122, diastolic_bp_mmhg: 80,
    bp_source: 'MANUAL_CUFF_ENTRY', signal_quality_idx: 88,
  });
  await createNews2(GREEN2_NEWS2_ID, GREEN2_ENCOUNTER_ID, {
    respiratory_rate_bpm: 18, supplemental_oxygen: false, consciousness_acvpu: 'ALERT',
    resp_subscore: 0, spo2_subscore: 0, temp_subscore: 0,
    sbp_subscore: 0, hr_subscore: 0, acvpu_subscore: 0, o2_subscore: 0,
  });
  await createReferral(GREEN2_REFERRAL_ID, GREEN2_ENCOUNTER_ID, shahana.patient_id, uhc.facility_id, village.facility_id, villageDoctor?.user_id ?? null, 'GREEN');

  return { 
    redEncounter: { encounter_id: RED_ENCOUNTER_ID }, 
    redReferral: { referral_id: RED_REFERRAL_ID },
    yellowEncounter: { encounter_id: YELLOW_ENCOUNTER_ID }, 
    yellowReferral: { referral_id: YELLOW_REFERRAL_ID },
    greenReferral: { referral_id: GREEN_REFERRAL_ID },
    green2Referral: { referral_id: GREEN2_REFERRAL_ID }
  };
}

async function seedAuditLogs(users: SeedUsers, patients: Patient[], referrals: SeedReferrals) {
  const { doctor, chw, admin } = users;
  const { yellowReferral, redEncounter, yellowEncounter } = referrals;
  const fatema = patients.find((p) => p.full_name === 'Fatema Begum')!;
  
  const auditLogs = [
    {
      actor_user_id: chw.user_id,
      actor_role: 'CAREGIVER',
      action_type: 'ENCOUNTER_CREATED',
      target_schema: 'clinical_core',
      target_table: 'encounters',
      target_record_id: redEncounter.encounter_id,
      metadata_jsonb: { method: 'POST', path: '/api/v1/encounters', ip: '10.0.0.5', statusCode: 201 },
    },
    {
      actor_user_id: chw.user_id,
      actor_role: 'CAREGIVER',
      action_type: 'ENCOUNTER_CREATED',
      target_schema: 'clinical_core',
      target_table: 'encounters',
      target_record_id: yellowEncounter.encounter_id,
      metadata_jsonb: { method: 'POST', path: '/api/v1/encounters', ip: '10.0.0.5', statusCode: 201 },
    },
    {
      actor_user_id: doctor.user_id,
      actor_role: 'DOCTOR',
      action_type: 'REFERRAL_ACCEPTED',
      target_schema: 'clinical_core',
      target_table: 'referrals',
      target_record_id: yellowReferral.referral_id,
      metadata_jsonb: { method: 'PATCH', path: `/api/v1/referrals/${yellowReferral.referral_id}`, ip: '10.0.0.10', statusCode: 200, action: 'ASSIGN' },
    },
    {
      actor_user_id: doctor.user_id,
      actor_role: 'DOCTOR',
      action_type: 'PATIENT_LOOKUP',
      target_schema: 'clinical_core',
      target_table: 'patients',
      target_record_id: fatema.patient_id,
      metadata_jsonb: { method: 'GET', path: `/api/v1/patients/${fatema.patient_id}`, ip: '10.0.0.10', statusCode: 200 },
    },
    {
      actor_user_id: admin.user_id,
      actor_role: 'ADMIN',
      action_type: 'USER_PROVISIONED',
      target_schema: 'auth_sec',
      target_table: 'users',
      target_record_id: doctor.user_id,
      metadata_jsonb: { method: 'POST', path: '/api/v1/users', ip: '10.0.0.1', statusCode: 201 },
    },
    {
      actor_user_id: doctor.user_id,
      actor_role: 'DOCTOR',
      action_type: 'PRESCRIPTION_ISSUED',
      target_schema: 'rx_ops',
      target_table: 'prescriptions',
      target_record_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      metadata_jsonb: { method: 'POST', path: '/api/v1/prescriptions', ip: '10.0.0.10', statusCode: 201 },
    },
  ];
  
  for (const log of auditLogs) {
    await prisma.clinicalAuditLog.create({ data: log });
  }
}

async function seedSmsLogs(users: SeedUsers, patients: Patient[], referrals: SeedReferrals) {
  const { doctor } = users;
  const karim = patients.find((p) => p.full_name === 'Abdul Karim')!;
  const fatema = patients.find((p) => p.full_name === 'Fatema Begum')!;
  const { redEncounter, yellowEncounter } = referrals;

  const smsLogs: Prisma.SmsDispatchLogUncheckedCreateInput[] = [
    {
      patient_id: karim.patient_id,
      encounter_id: redEncounter.encounter_id,
      triggered_by_user_id: doctor.user_id,
      template_code: 'REFERRAL_URGENT',
      recipient_phone_hash: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2',
      masked_phone_preview: '+8801712345601',
      opaque_ref_code: 'RVT-A1B2C3',
      gateway_provider: 'SIMULATED',
      gateway_message_id: 'sim-msg-001',
      segment_count: 2,
      delivery_status: 'SENT_TO_GATEWAY',
      queued_at: new Date(Date.now() - 80 * 60 * 1000),
    },
    {
      patient_id: fatema.patient_id,
      encounter_id: yellowEncounter.encounter_id,
      triggered_by_user_id: doctor.user_id,
      template_code: 'FOLLOWUP',
      recipient_phone_hash: 'b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c',
      masked_phone_preview: '+8801712345603',
      opaque_ref_code: 'RVT-D4E5F6',
      gateway_provider: 'SIMULATED',
      gateway_message_id: 'sim-msg-002',
      segment_count: 1,
      delivery_status: 'DELIVERED',
      queued_at: new Date(Date.now() - 2 * 60 * 60 * 1000),
      delivered_at: new Date(Date.now() - 1 * 60 * 60 * 1000),
    },
    {
      patient_id: karim.patient_id,
      encounter_id: redEncounter.encounter_id,
      triggered_by_user_id: doctor.user_id,
      template_code: 'RX_READY',
      recipient_phone_hash: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2',
      masked_phone_preview: '+8801712345601',
      opaque_ref_code: 'RVT-G7H8I9',
      gateway_provider: 'SIMULATED',
      gateway_message_id: 'sim-msg-003',
      segment_count: 1,
      delivery_status: 'QUEUED',
      queued_at: new Date(Date.now() - 30 * 60 * 1000),
    },
  ];
  
  for (const log of smsLogs) {
    await prisma.smsDispatchLog.create({ data: log });
  }
}

async function main(): Promise<void> {
  console.log('[smoke-seed] starting rich smoke-test data seed');
  
  const { facilities, users, drugs } = await getExistingData();

  // Idempotent cleanup of smoke-test clinical records (child -> parent).
  // Full reset of smoke-owned tables so prior smoke runs never leave stale
  // non-UUID or half-seeded rows behind.
  await prisma.smsDispatchLog.deleteMany({});
  await prisma.clinicalAuditLog.deleteMany({});
  await prisma.prescription.deleteMany({});
  await prisma.diagnosis.deleteMany({});
  await prisma.referral.deleteMany({});
  await prisma.encounterNews2Input.deleteMany({});
  await prisma.encounterVitals.deleteMany({});
  await prisma.encounter.deleteMany({});

  // Ensure the verification doctor account (dr.ayesha) exists for smoke tests.
  const ayesha = await prisma.user.upsert({
    where: { email: DR_AYESHA_EMAIL },
    update: {
      full_name: 'Dr. Ayesha Rahman',
      role: 'DOCTOR',
      facility_id: facilities.uhc.facility_id,
      bmdc_reg_no: 'BMDC-AYESHA-001',
      is_active: true,
    },
    create: {
      user_id: DR_AYESHA_USER_ID,
      username: 'dr.ayesha',
      email: DR_AYESHA_EMAIL,
      phone_e164: '+8801712345699',
      password_hash: await (async () => {
        const { hashPassword } = await import('../src/app/module/user/user.service');
        return hashPassword(DR_AYESHA_PASSWORD);
      })(),
      role: 'DOCTOR',
      facility_id: facilities.uhc.facility_id,
      bmdc_reg_no: 'BMDC-AYESHA-001',
      full_name: 'Dr. Ayesha Rahman',
      is_active: true,
    },
  });

  console.log('[smoke-seed] existing data loaded', { facilities: Object.keys(facilities).length, users: Object.keys(users).length, drugs: drugs.length, ayesha: ayesha.user_id });
  
  const allUsers = await prisma.user.findMany();
  const patients = await seedSmokePatients(users, facilities);
  console.log('[smoke-seed] patients created', patients.map(p => p.full_name));
  
  const uhcDoctor = allUsers.find((u: any) => u.role === 'DOCTOR' && u.facility_id === facilities.uhc.facility_id);
  const villageDoctor = allUsers.find((u: any) => u.role === 'DOCTOR' && u.facility_id === facilities.village.facility_id);

  const referrals = await seedEncountersAndReferrals(users, facilities, patients, uhcDoctor, villageDoctor, ayesha);
  console.log('[smoke-seed] encounters & referrals created', { 
    red: referrals.redReferral.referral_id, 
    yellow: referrals.yellowReferral.referral_id,
    green: referrals.greenReferral.referral_id,
    green2: referrals.green2Referral.referral_id
  });
  
  await seedAuditLogs(users, patients, referrals);
  console.log('[smoke-seed] audit logs created');
  
  await seedSmsLogs(users, patients, referrals);
  console.log('[smoke-seed] SMS logs created');
  
  console.log('[smoke-seed] completed successfully');
}

main()
  .catch((error) => {
    console.error('[smoke-seed] failed', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });