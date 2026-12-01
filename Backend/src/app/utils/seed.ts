import { prisma, disconnectPrisma } from '../lib/prisma';
import { hashPassword } from '../module/user/user.service';
import { digestThresholds } from '../module/ruleset/ruleset.service';
import { BUILT_IN_TEMPLATES, analyzeSmsEncoding, renderTemplate } from './smsGateway';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required for seeding; see .env.example`);
  }
  return value;
}

const SEED_PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const SEED_PATIENT_USER_ID = '22222222-2222-4222-8222-222222222222';
const SEED_CARD_NFC = '04A1B2C3D4E5F6';
const SEED_CARD_QR = 'RVT-QR-0001';

const NEW_FORMAT = 'NEWS2-BD-1.0.0';
const NEW_THRESHOLDS = {
  redScoreThreshold: 7,
  yellowScoreThreshold: 5,
  singleParamRed: true,
  respScale: 'STANDARD',
  spo2Scale: 'SCALE_1',
};

async function seedFacilities() {
  const definitions = [
    {
      facility_code: 'RVT-VCC-001',
      name: 'Char Rajibpur Village Community Clinic',
      tier_level: 'VILLAGE_CC' as const,
      upazila: 'Char Rajibpur',
      district: 'Kurigram',
      division: 'Rangpur',
      latitude: 25.4001,
      longitude: 89.7231,
    },
    {
      facility_code: 'RVT-USC-001',
      name: 'Char Rajibpur Union Sub-centre',
      tier_level: 'UNION_SUBCENTRE' as const,
      upazila: 'Char Rajibpur',
      district: 'Kurigram',
      division: 'Rangpur',
      latitude: 25.4102,
      longitude: 89.7302,
    },
    {
      facility_code: 'RVT-UHC-001',
      name: 'Char Rajibpur Upazila Health Complex',
      tier_level: 'UPAZILA_UHC' as const,
      upazila: 'Char Rajibpur',
      district: 'Kurigram',
      division: 'Rangpur',
      latitude: 25.4215,
      longitude: 89.7458,
    },
    {
      facility_code: 'RVT-DH-001',
      name: 'Kurigram District Hospital',
      tier_level: 'DISTRICT_HOSPITAL' as const,
      upazila: 'Kurigram Sadar',
      district: 'Kurigram',
      division: 'Rangpur',
      latitude: 25.8072,
      longitude: 89.6291,
    },
  ];

  const facilities = new Map<string, Awaited<ReturnType<typeof prisma.facility.upsert>>>();

  for (const definition of definitions) {
    const facility = await prisma.facility.upsert({
      where: { facility_code: definition.facility_code },
      update: {},
      create: definition,
    });
    facilities.set(definition.tier_level, facility);
  }

  return facilities;
}

async function seedUsers(facilities: Map<string, { facility_id: string }>) {
  const village = facilities.get('VILLAGE_CC')!;
  const uhc = facilities.get('UPAZILA_UHC')!;
  const district = facilities.get('DISTRICT_HOSPITAL')!;

  const adminPassword = await hashPassword(requiredEnv('SEED_ADMIN_PASSWORD'));
  const doctorPassword = await hashPassword(requiredEnv('SEED_DOCTOR_PASSWORD'));
  const chwPassword = await hashPassword(requiredEnv('SEED_CHW_PASSWORD'));
  const patientPassword = await hashPassword(requiredEnv('SEED_PATIENT_PASSWORD'));

  const admin = await prisma.user.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      email: 'admin@ruralvital.health',
      phone_e164: '+8801700000001',
      password_hash: adminPassword,
      role: 'ADMIN',
      facility_id: district.facility_id,
      full_name: 'System Administrator',
    },
  });

  const doctor = await prisma.user.upsert({
    where: { username: 'dr.rahman' },
    update: {},
    create: {
      username: 'dr.rahman',
      email: 'doctor@ruralvital.health',
      phone_e164: '+8801700000002',
      password_hash: doctorPassword,
      role: 'DOCTOR',
      facility_id: uhc.facility_id,
      bmdc_reg_no: 'BMDC-A-54321',
      full_name: 'Dr. Ayesha Rahman',
    },
  });

  const caregiver = await prisma.user.upsert({
    where: { username: 'chw.hasina' },
    update: {},
    create: {
      username: 'chw.hasina',
      email: 'chw@ruralvital.health',
      phone_e164: '+8801700000003',
      password_hash: chwPassword,
      role: 'CAREGIVER',
      facility_id: village.facility_id,
      full_name: 'Hasina Begum (CHW)',
    },
  });

  const patientUser = await prisma.user.upsert({
    where: { username: 'patient.demo' },
    update: {},
    create: {
      user_id: SEED_PATIENT_USER_ID,
      username: 'patient.demo',
      phone_e164: '+8801700000004',
      password_hash: patientPassword,
      role: 'PATIENT',
      facility_id: null,
      full_name: 'Rahima Khatun',
    },
  });

  return { admin, doctor, caregiver, patientUser, village, uhc, district };
}

async function seedPatient(
  adminUserId: string,
  villageFacilityId: string,
  patientUserId: string,
) {
  const patient = await prisma.patient.upsert({
    where: { patient_id: SEED_PATIENT_ID },
    update: {},
    create: {
      patient_id: SEED_PATIENT_ID,
      full_name: 'Rahima Khatun',
      date_of_birth: new Date('1988-04-12T00:00:00.000Z'),
      sex: 'FEMALE',
      blood_group: 'B_POS',
      phone_e164: '+8801712345678',
      village_name: 'Char Rajibpur',
      upazila: 'Char Rajibpur',
      emergency_contact_phone: '+8801712345679',
      sms_consent: true,
      phone_ownership: 'PERSONAL',
      sms_language: 'BN',
      user_id: patientUserId,
      registered_by_user_id: adminUserId,
      registered_facility_id: villageFacilityId,
    },
  });

  await prisma.patientCard.upsert({
    where: { nfc_uid_hex: SEED_CARD_NFC },
    update: {},
    create: {
      patient_id: patient.patient_id,
      nfc_uid_hex: SEED_CARD_NFC,
      qr_serial_code: SEED_CARD_QR,
      card_status: 'ACTIVE',
      issued_by_user_id: adminUserId,
    },
  });

  return patient;
}

async function seedFormulary() {
  const drugs = [
    {
      generic_name: 'Paracetamol',
      brand_example: 'Napa',
      dosage_form: 'TABLET',
      strength_label: '500 mg',
      default_sig_code: '1+0+1',
      is_essential_list: true,
    },
    {
      generic_name: 'Amoxicillin',
      brand_example: 'Moxacil',
      dosage_form: 'CAPSULE',
      strength_label: '500 mg',
      default_sig_code: '1+1+1',
      is_essential_list: true,
    },
    {
      generic_name: 'Azithromycin',
      brand_example: 'Zimax',
      dosage_form: 'TABLET',
      strength_label: '500 mg',
      default_sig_code: '1+0+0',
      is_essential_list: true,
    },
    {
      generic_name: 'Metronidazole',
      brand_example: 'Flagyl',
      dosage_form: 'TABLET',
      strength_label: '400 mg',
      default_sig_code: '1+1+1',
      is_essential_list: true,
    },
    {
      generic_name: 'Omeprazole',
      brand_example: 'Seclo',
      dosage_form: 'CAPSULE',
      strength_label: '20 mg',
      default_sig_code: '1+0+0',
      is_essential_list: true,
    },
    {
      generic_name: 'Salbutamol',
      brand_example: 'Ventolin',
      dosage_form: 'INHALER',
      strength_label: '100 mcg',
      default_sig_code: '2+0+2',
      is_essential_list: true,
    },
    {
      generic_name: 'Amlodipine',
      brand_example: 'Amdocal',
      dosage_form: 'TABLET',
      strength_label: '5 mg',
      default_sig_code: '1+0+0',
      is_essential_list: true,
    },
    {
      generic_name: 'Oral Rehydration Salt',
      brand_example: 'Orsaline-N',
      dosage_form: 'SACHET',
      strength_label: '20.5 g',
      default_sig_code: '1+1+1',
      is_essential_list: true,
    },
  ];

  for (const drug of drugs) {
    await prisma.drugFormulary.upsert({
      where: {
        generic_name_strength_label: {
          generic_name: drug.generic_name,
          strength_label: drug.strength_label,
        },
      },
      update: {},
      create: drug,
    });
  }

  return drugs.length;
}

async function seedRuleset(adminUserId: string) {
  const digest = digestThresholds(NEW_THRESHOLDS);

  const existing = await prisma.triageRuleset.findUnique({ where: { version_tag: NEW_FORMAT } });
  if (existing) return existing;

  const ruleset = await prisma.$transaction(async (tx) => {
    await tx.triageRuleset.updateMany({
      where: { is_active: true },
      data: { is_active: false },
    });

    return tx.triageRuleset.create({
      data: {
        version_tag: NEW_FORMAT,
        thresholds_jsonb: NEW_THRESHOLDS as never,
        sha256_digest: digest,
        admin_signature_b64: Buffer.from('seed-admin-attestation:NEWS2-BD-1.0.0').toString('base64'),
        signed_by_user_id: adminUserId,
        is_active: true,
      },
    });
  });

  return ruleset;
}

async function seedSmsTemplates(adminUserId: string) {
  const sampleRef = 'RVT-A1B2C3';
  let count = 0;

  for (const [templateCode, languageMap] of Object.entries(BUILT_IN_TEMPLATES)) {
    for (const language of ['BN', 'EN'] as const) {
      const template = languageMap[language];
      if (!template) continue;

      const rendered = renderTemplate(template, { refCode: sampleRef });
      const analysis = analyzeSmsEncoding(rendered);

      await prisma.smsTemplate.upsert({
        where: {
          template_code_language: { template_code: templateCode, language },
        },
        update: {},
        create: {
          template_code: templateCode,
          language,
          body_template: template,
          encoding_type: analysis.encoding,
          char_count: analysis.charCount,
          segment_count: analysis.segmentCount,
          is_active: true,
          approved_by_user_id: adminUserId,
        },
      });
      count += 1;
    }
  }

  return count;
}

async function main(): Promise<void> {
  console.log('[seed] starting idempotent seed');

  const facilities = await seedFacilities();
  const users = await seedUsers(facilities);
  await seedPatient(users.admin.user_id, users.village.facility_id, users.patientUser.user_id);
  const drugCount = await seedFormulary();
  const ruleset = await seedRuleset(users.admin.user_id);
  const templateCount = await seedSmsTemplates(users.admin.user_id);

  console.log('[seed] completed');
  console.log(
    JSON.stringify(
      {
        facilities: facilities.size,
        drugs: drugCount,
        ruleset: { version: ruleset.version_tag, digest: ruleset.sha256_digest },
        smsTemplates: templateCount,
        accounts: [
          { username: 'admin', role: 'ADMIN', passwordFrom: 'SEED_ADMIN_PASSWORD' },
          { username: 'dr.rahman', role: 'DOCTOR', passwordFrom: 'SEED_DOCTOR_PASSWORD' },
          { username: 'chw.hasina', role: 'CAREGIVER', passwordFrom: 'SEED_CHW_PASSWORD' },
          { username: 'patient.demo', role: 'PATIENT', passwordFrom: 'SEED_PATIENT_PASSWORD' },
        ],
        seedPatientId: SEED_PATIENT_ID,
        seedCardNfcUid: SEED_CARD_NFC,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error('[seed] failed', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
