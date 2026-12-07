import { prisma, disconnectPrisma } from '../src/app/lib/prisma';
import { randomUUID } from 'crypto';

const SEED_PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const SEED_CARD_NFC = '04A1B2C3D4E5F6';
const SEED_CARD_QR = 'RVT-QR-0001';

const RED_ENCOUNTER_ID = '11111111-1111-4111-8111-111111111111';
const RED_VITAL_ID = '22222222-2222-4222-8222-222222222222';
const RED_NEWS2_ID = '33333333-3333-4333-8333-333333333333';
const RED_REFERRAL_ID = '44444444-4444-4444-8444-444444444444';

const YELLOW_ENCOUNTER_ID = '55555555-5555-4555-8555-555555555555';
const YELLOW_VITAL_ID = '66666666-6666-4666-8666-666666666666';
const YELLOW_NEWS2_ID = '77777777-7777-4777-8777-777777777777';
const YELLOW_REFERRAL_ID = '88888888-8888-4888-8888-888888888888';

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

async function seedSmokePatients(users: any, facilities: any) {
  const patients = [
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

async function seedEncountersAndReferrals(users: any, facilities: any, patients: any) {
  const { uhc, village, district } = facilities;
  const { doctor, chw } = users;
  
  // Find patient IDs
  const karim = patients.find(p => p.full_name === 'Abdul Karim')!;
  const fatema = patients.find(p => p.full_name === 'Fatema Begum')!;
  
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
  
  console.log('[smoke-seed] device_id:', device);
  console.log('[smoke-seed] karimCard:', karimCard.card_id);
  console.log('[smoke-seed] fatemaCard:', fatemaCard.card_id);
  console.log('[smoke-seed] ruleset:', ruleset);
  
  // RED encounter for Abdul Karim (critical vitals)
  const redEncounter = await prisma.encounter.create({
    data: {
      encounter_id: RED_ENCOUNTER_ID,
      patient_id: karim.patient_id,
      card_id: karimCard.card_id,
      device_id: device,
      chw_user_id: chw.user_id,
      facility_id: uhc.facility_id,
      ruleset_id: ruleset,
      recorded_at_rtc: new Date(Date.now() - 2 * 60 * 60 * 1000),
      news2_total_score: 9,
      triage_tier: 'RED',
      triggered_params: ['spo2'],
      cbor_payload_b64: '',
      payload_sha256_hex: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      ecdsa_sig_raw_hex: '0000000000000000000000000000000000000000000000000000000000000000',
      signature_verified: true,
    },
  });
  
  // Create vitals for RED encounter
  await prisma.encounterVitals.create({
    data: {
      vital_id: RED_VITAL_ID,
      encounter_id: RED_ENCOUNTER_ID,
      spo2_pct: 85,
      heart_rate_bpm: 125,
      body_temp_c: 38.5,
      systolic_bp_mmhg: 85,
      diastolic_bp_mmhg: 55,
      bp_source: 'BLE_GATT_0x1810',
      signal_quality_idx: 85,
      measured_at: new Date(Date.now() - 2 * 60 * 60 * 1000),
    },
  });
  
  await prisma.encounterNews2Input.create({
    data: {
      news2_input_id: RED_NEWS2_ID,
      encounter_id: RED_ENCOUNTER_ID,
      respiratory_rate_bpm: 28,
      supplemental_oxygen: true,
      consciousness_acvpu: 'VOICE',
      resp_subscore: 3,
      spo2_subscore: 3,
      temp_subscore: 1,
       sbp_subscore: 2,
       hr_subscore: 2,
      acvpu_subscore: 3,
      o2_subscore: 1,
    },
  });
  
  // Create RED referral (auto-created by gateway, but we create it manually for smoke test)
  const redReferral = await prisma.referral.create({
    data: {
      referral_id: RED_REFERRAL_ID,
      encounter_id: RED_ENCOUNTER_ID,
      patient_id: karim.patient_id,
      from_facility_id: uhc.facility_id,
      to_facility_id: district.facility_id,
      assigned_doctor_id: doctor.user_id,
      initial_tier: 'RED',
      effective_tier: 'RED',
      status: 'OPEN',
      referred_at: new Date(Date.now() - 90 * 60 * 1000), // 1.5 hours ago
    },
  });
  
  // YELLOW encounter for Fatema Begum
  const yellowEncounter = await prisma.encounter.create({
    data: {
      encounter_id: YELLOW_ENCOUNTER_ID,
      patient_id: fatema.patient_id,
      card_id: fatemaCard.card_id,
      device_id: device,
      chw_user_id: chw.user_id,
      facility_id: village.facility_id,
      ruleset_id: ruleset,
      recorded_at_rtc: new Date(Date.now() - 4 * 60 * 60 * 1000), // 4 hours ago
      news2_total_score: 5,
      triage_tier: 'YELLOW',
      triggered_params: ['spo2_pct', 'respiratory_rate_bpm'],
      cbor_payload_b64: '',
      payload_sha256_hex: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
       ecdsa_sig_raw_hex: '0000000000000000000000000000000000000000000000000000000000000000',
      signature_verified: true,
    },
  });
  
  await prisma.encounterVitals.create({
    data: {
      vital_id: YELLOW_VITAL_ID,
      encounter_id: YELLOW_ENCOUNTER_ID,
      spo2_pct: 92,
      heart_rate_bpm: 95,
      body_temp_c: 37.8,
      systolic_bp_mmhg: 130,
      diastolic_bp_mmhg: 85,
      bp_source: 'MANUAL_CUFF_ENTRY',
      signal_quality_idx: 78,
      measured_at: new Date(Date.now() - 4 * 60 * 60 * 1000),
    },
  });
  
  await prisma.encounterNews2Input.create({
    data: {
      news2_input_id: YELLOW_NEWS2_ID,
      encounter_id: YELLOW_ENCOUNTER_ID,
      respiratory_rate_bpm: 22,
      supplemental_oxygen: false,
      consciousness_acvpu: 'ALERT',
      resp_subscore: 2,
      spo2_subscore: 2,
      temp_subscore: 1,
       sbp_subscore: 0,
       hr_subscore: 0,
      acvpu_subscore: 0,
      o2_subscore: 0,
    },
  });
  
  const yellowReferral = await prisma.referral.create({
    data: {
      referral_id: YELLOW_REFERRAL_ID,
      encounter_id: YELLOW_ENCOUNTER_ID,
      patient_id: fatema.patient_id,
      from_facility_id: village.facility_id,
      to_facility_id: uhc.facility_id,
      assigned_doctor_id: doctor.user_id,
      initial_tier: 'YELLOW',
      effective_tier: 'YELLOW',
      status: 'IN_CONSULTATION',
      referred_at: new Date(Date.now() - 3 * 60 * 60 * 1000), // 3 hours ago
      seen_at: new Date(Date.now() - 60 * 60 * 1000), // 1 hour ago
    },
  });
  
  return { 
    redEncounter: { encounter_id: RED_ENCOUNTER_ID }, 
    redReferral: { referral_id: RED_REFERRAL_ID },
    yellowEncounter: { encounter_id: YELLOW_ENCOUNTER_ID }, 
    yellowReferral: { referral_id: YELLOW_REFERRAL_ID }
  };
}

async function seedAuditLogs(users: any, facilities: any, patients: any, referrals: any) {
  const { doctor, chw, admin } = users;
  const { uhc, village, district } = facilities;
  const { redReferral, yellowReferral, redEncounter, yellowEncounter } = referrals;
  const karim = patients.find(p => p.full_name === 'Abdul Karim')!;
  const fatema = patients.find(p => p.full_name === 'Fatema Begum')!;
  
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

async function seedSmsLogs(users: any, patients: any, referrals: any) {
  const { doctor } = users;
  const karim = patients.find(p => p.full_name === 'Abdul Karim')!;
  const fatema = patients.find(p => p.full_name === 'Fatema Begum')!;
  const { redReferral, yellowReferral, redEncounter, yellowEncounter } = referrals;
  
  const smsLogs = [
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

  // Idempotent cleanup of smoke-test records (child -> parent)
  await prisma.smsDispatchLog.deleteMany({});
  await prisma.clinicalAuditLog.deleteMany({});
  await prisma.referral.deleteMany({ where: { referral_id: { in: [RED_REFERRAL_ID, YELLOW_REFERRAL_ID] } } });
  await prisma.encounterNews2Input.deleteMany({ where: { encounter_id: { in: [RED_ENCOUNTER_ID, YELLOW_ENCOUNTER_ID] } } });
  await prisma.encounterVitals.deleteMany({ where: { encounter_id: { in: [RED_ENCOUNTER_ID, YELLOW_ENCOUNTER_ID] } } });
  await prisma.encounter.deleteMany({ where: { encounter_id: { in: [RED_ENCOUNTER_ID, YELLOW_ENCOUNTER_ID] } } });
  console.log('[smoke-seed] existing data loaded', { facilities: Object.keys(facilities).length, users: Object.keys(users).length, drugs: drugs.length });
  
  const patients = await seedSmokePatients(users, facilities);
  console.log('[smoke-seed] patients created', patients.map(p => p.full_name));
  
  const referrals = await seedEncountersAndReferrals(users, facilities, patients);
  console.log('[smoke-seed] encounters & referrals created', { 
    red: referrals.redReferral.referral_id, 
    yellow: referrals.yellowReferral.referral_id 
  });
  
  await seedAuditLogs(users, facilities, patients, referrals);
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