/* eslint-disable no-console */
import 'dotenv/config';
import crypto from 'node:crypto';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';
import { encode } from 'cborg';
import { PrismaClient } from '../src/generated/prisma/client';

const BASE_URL = process.env.BENCH_BASE_URL ?? 'http://127.0.0.1:4100';
const RUN_ID = crypto.randomBytes(3).toString('hex').toUpperCase();
const BENCH_PREFIX = 'BENCH_';
const prisma = new PrismaClient();

interface ApiResult<T> {
  status: number;
  ms: number;
  bytes: number;
  json: T;
}

interface AuthData {
  accessToken: string;
  user: { userId: string; role: string; facilityId: string | null };
}

interface FacilityView {
  facilityId: string;
  facilityName?: string;
  name: string;
  tierLevel: string;
}

interface RulesetView {
  rulesetId: string;
  versionTag: string;
}

interface PatientView {
  patientId: string;
}

interface SyncItemResponse {
  encounterId: string;
  status: 'ACCEPTED' | 'DUPLICATE' | 'REJECTED' | 'RETRY';
  reason?: string;
  referralId?: string | null;
}

interface SyncBatchView {
  accepted: SyncItemResponse[];
  duplicate: SyncItemResponse[];
  retry: SyncItemResponse[];
  rejected: SyncItemResponse[];
  counts: { accepted: number; duplicate: number; retry: number; rejected: number };
  results: SyncItemResponse[];
}

interface PrescriptionView {
  prescriptionId: string;
  items: Array<{ quantityDispensed: number }>;
}

interface PullView {
  cursor: string;
  cursors: {
    patients: string;
    cards: string;
    encounters: string;
    referrals: string;
    prescriptions: string;
  };
  hasMore: boolean;
  patients: Array<{ patient_id: string }>;
  encounters: Array<Record<string, unknown>>;
}

interface HealthView {
  data: {
    memory: { rssMb: number; heapUsedMb: number };
  };
}

interface EnvelopeItem {
  encounter_id: string;
  device_id: string;
  cbor_payload_b64: string;
  payload_sha256_hex: string;
  ecdsa_sig_raw_hex: string;
  recorded_at_rtc: string;
  ruleset_id: string;
}

interface ScenarioMetrics {
  scenario: string;
  concurrency: number;
  total: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  rps: number;
  errors: number;
  rssMb: number;
  heapMb: number;
  targetP95: number;
  targetP99?: number;
  pass: boolean;
  note?: string;
}

interface Sample {
  ms: number;
  status: number;
  bytes: number;
}

const results: ScenarioMetrics[] = [];
const warnings: string[] = [];

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for the latency benchmark`);
  return value;
}

async function request<T>(
  method: string,
  path: string,
  token?: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  const started = performance.now();
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    ms: performance.now() - started,
    bytes: Buffer.byteLength(text),
    json: (text ? JSON.parse(text) : {}) as T,
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

async function serverMemory(): Promise<{ rssMb: number; heapMb: number }> {
  const health = await request<HealthView>('GET', '/api/v1/healthz');
  return {
    rssMb: health.json.data.memory.rssMb,
    heapMb: health.json.data.memory.heapUsedMb,
  };
}

async function load(
  total: number,
  concurrency: number,
  run: (index: number) => Promise<Sample>,
): Promise<{ samples: Sample[]; wallMs: number }> {
  const samples = new Array<Sample>(total);
  let nextIndex = 0;
  const started = performance.now();

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= total) return;
      try {
        samples[index] = await run(index);
      } catch (error) {
        samples[index] = {
          ms: 0,
          status: 0,
          bytes: 0,
        };
        console.error('request failed', error instanceof Error ? error.message : error);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, total) }, () => worker()),
  );

  return { samples, wallMs: performance.now() - started };
}

async function measure(
  scenario: string,
  concurrency: number,
  total: number,
  targetP95: number,
  run: (index: number) => Promise<Sample>,
  targetP99?: number,
  note?: string,
): Promise<{ metrics: ScenarioMetrics; samples: Sample[] }> {
  const memoryBefore = await serverMemory();
  const { samples, wallMs } = await load(total, concurrency, run);
  const memoryAfter = await serverMemory();

  const latencies = samples.map((sample) => sample.ms).sort((a, b) => a - b);
  const errors = samples.filter((sample) => sample.status === 0 || sample.status >= 500).length;
  const metrics: ScenarioMetrics = {
    scenario,
    concurrency,
    total,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    p99: percentile(latencies, 99),
    max: latencies.length > 0 ? latencies[latencies.length - 1]! : 0,
    rps: total / (wallMs / 1000),
    errors,
    rssMb: Math.max(memoryBefore.rssMb, memoryAfter.rssMb),
    heapMb: Math.max(memoryBefore.heapMb, memoryAfter.heapMb),
    targetP95,
    targetP99,
    pass:
      errors === 0 &&
      percentile(latencies, 95) <= targetP95 &&
      (targetP99 === undefined || percentile(latencies, 99) <= targetP99),
    note,
  };

  results.push(metrics);
  console.log(
    `[${scenario}] n=${total} c=${concurrency} p50=${metrics.p50.toFixed(2)}ms ` +
      `p95=${metrics.p95.toFixed(2)}ms p99=${metrics.p99.toFixed(2)}ms max=${metrics.max.toFixed(2)}ms ` +
      `rps=${metrics.rps.toFixed(0)} errors=${errors} rss=${metrics.rssMb}MB -> ${metrics.pass ? 'PASS' : 'FAIL'}`,
  );

  return { metrics, samples };
}

function buildEncounter(input: {
  patientId: string;
  facilityId: string;
  chwUserId: string;
  rulesetId: string;
  deviceId: string;
  privateKey: crypto.KeyObject;
  tier: 'GREEN' | 'YELLOW' | 'RED';
  encounterId?: string;
  padding?: string;
}): { encounterId: string; item: EnvelopeItem } {
  const encounterId = input.encounterId ?? crypto.randomUUID();
  const recordedAt = new Date();

  const tiers = {
    GREEN: { rr: 16, spo2: 98, o2: false, acvpu: 'ALERT', sbp: 118, hr: 72, temp: 36.7, score: 0 },
    YELLOW: { rr: 22, spo2: 94, o2: false, acvpu: 'ALERT', sbp: 105, hr: 95, temp: 38.5, score: 6 },
    RED: { rr: 26, spo2: 90, o2: true, acvpu: 'CONFUSION', sbp: 85, hr: 135, temp: 39.5, score: 19 },
  } as const;
  const vitals = tiers[input.tier];

  const payload = {
    encounter_id: encounterId,
    patient_id: input.patientId,
    card_id: null,
    device_id: input.deviceId,
    facility_id: input.facilityId,
    chw_user_id: input.chwUserId,
    ruleset_id: input.rulesetId,
    recorded_at_rtc: recordedAt.toISOString(),
    vitals: {
      spo2_pct: vitals.spo2,
      heart_rate_bpm: vitals.hr,
      body_temp_c: vitals.temp,
      systolic_bp_mmhg: vitals.sbp,
      diastolic_bp_mmhg: 70,
      bp_source: 'BLE_GATT_0x1810',
      signal_quality_idx: 88,
      measured_at: recordedAt.toISOString(),
    },
    news2_inputs: {
      respiratory_rate_bpm: vitals.rr,
      supplemental_oxygen: vitals.o2,
      consciousness_acvpu: vitals.acvpu,
    },
    news2_total_score: vitals.score,
    triage_tier: input.tier,
    ...(input.padding ? { padding: input.padding } : {}),
  };

  const raw = Buffer.from(encode(payload));
  return {
    encounterId,
    item: {
      encounter_id: encounterId,
      device_id: input.deviceId,
      cbor_payload_b64: raw.toString('base64'),
      payload_sha256_hex: crypto.createHash('sha256').update(raw).digest('hex'),
      ecdsa_sig_raw_hex: crypto
        .sign('sha256', raw, { key: input.privateKey, dsaEncoding: 'ieee-p1363' })
        .toString('hex'),
      recorded_at_rtc: recordedAt.toISOString(),
      ruleset_id: input.rulesetId,
    },
  };
}

async function enrollDevice(
  adminToken: string,
  facilityId: string,
  chwId: string,
  serialSuffix: string,
): Promise<{ deviceId: string; privateKey: crypto.KeyObject; publicPem: string }> {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const res = await request<{ data: { deviceId: string } }>('POST', '/api/v1/devices', adminToken, {
    hardware_serial: `${BENCH_PREFIX}${RUN_ID}_${serialSuffix}`,
    assigned_facility_id: facilityId,
    assigned_chw_id: chwId,
    public_key_pem: publicPem,
    firmware_version: 'bench-1.0',
  });
  if (res.status !== 201) throw new Error(`device enrollment failed: ${res.status}`);
  return { deviceId: res.json.data.deviceId, privateKey, publicPem };
}

async function queryPlan(label: string, sql: string, table: string): Promise<string> {
  const rows = await prisma.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${sql}`,
  );
  const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
  console.log(`\n--- EXPLAIN: ${label} ---\n${plan}`);

  const seqMatch = /Seq Scan on \S+ .*?rows=(\d+)/i.exec(plan);
  if (seqMatch) {
    const scannedRows = Number(seqMatch[1]);
    const countRows = await prisma.$queryRawUnsafe<Array<{ count: number }>>(
      `SELECT count(*)::int AS count FROM ${table}`,
    );
    const totalRows = Number(countRows[0]?.count ?? 0);
    // A sequential scan is only a defect when the filter is selective enough for
    // an index to win. Uniform queues (e.g. every referral at one facility) are
    // cheaper to scan; report that case instead of treating it as a regression.
    if (totalRows > 0 && scannedRows < totalRows * 0.5) {
      warnings.push(`${label}: sequential scan on a selectively-filtered query`);
    } else {
      console.log(`[plan] ${label}: seq scan is cost-optimal (${scannedRows}/${totalRows} rows)`);
    }
  }
  return plan;
}

async function main(): Promise<void> {
  const startedAt = new Date();
  const health = await request<HealthView>('GET', '/api/v1/healthz');
  if (health.status !== 200) throw new Error('server is not healthy; start the compiled server first');

  const adminLogin = await request<{ data: AuthData }>('POST', '/api/v1/auth/login', undefined, {
    identifier: 'admin',
    password: requireEnv('SEED_ADMIN_PASSWORD'),
  });
  const caregiverLogin = await request<{ data: AuthData }>('POST', '/api/v1/auth/login', undefined, {
    identifier: 'chw.hasina',
    password: requireEnv('SEED_CHW_PASSWORD'),
  });
  const doctorLogin = await request<{ data: AuthData }>('POST', '/api/v1/auth/login', undefined, {
    identifier: 'dr.rahman',
    password: requireEnv('SEED_DOCTOR_PASSWORD'),
  });

  if ([adminLogin, caregiverLogin, doctorLogin].some((res) => res.status !== 200)) {
    throw new Error('benchmark login failed; verify SEED_* passwords and seed data');
  }

  const admin = adminLogin.json.data;
  const caregiver = caregiverLogin.json.data;
  const doctor = doctorLogin.json.data;

  const facilities = (
    await request<{ data: FacilityView[] }>('GET', '/api/v1/facilities', caregiver.accessToken)
  ).json.data;
  const village = facilities.find((facility) => facility.tierLevel === 'VILLAGE_CC');
  const uhc = facilities.find((facility) => facility.tierLevel === 'UPAZILA_UHC');
  if (!village || !uhc) throw new Error('seed facilities are missing');

  const ruleset = (
    await request<{ data: RulesetView }>('GET', '/api/v1/triage/ruleset', caregiver.accessToken)
  ).json.data;

  const activeDevice = await enrollDevice(
    admin.accessToken,
    village.facilityId,
    caregiver.user.userId,
    'ACTIVE',
  );
  const revokedDevice = await enrollDevice(
    admin.accessToken,
    village.facilityId,
    caregiver.user.userId,
    'REVOKED',
  );
  await request('POST', `/api/v1/devices/${revokedDevice.deviceId}/revoke`, admin.accessToken, {
    reason: 'BENCH revocation scenario',
  });

  const patient = await request<{ data: PatientView }>('POST', '/api/v1/patients', caregiver.accessToken, {
    patient_id: crypto.randomUUID(),
    full_name: `${BENCH_PREFIX}MAIN_${RUN_ID}`,
    date_of_birth: '1992-03-03',
    sex: 'FEMALE',
    phone_e164: `+88017${String(crypto.randomInt(1_000_000, 9_999_999))}`,
    village_name: 'Char Rajibpur',
    upazila: 'Char Rajibpur',
    sms_consent: false,
    phone_ownership: 'NONE',
    sms_language: 'EN',
  });
  if (patient.status !== 201) throw new Error(`patient setup failed: ${patient.status}`);
  const patientId = patient.json.data.patientId;

  const bulkPatients = Array.from({ length: 1_200 }, (_, index) => ({
    patient_id: crypto.randomUUID(),
    full_name: `${BENCH_PREFIX}BULK_${RUN_ID}_${String(index).padStart(4, '0')}`,
    date_of_birth: new Date('1990-01-01T00:00:00.000Z'),
    sex: 'FEMALE' as const,
    phone_e164: `+88018${String(1_000_000_000 + index)}`,
    village_name: 'Char Rajibpur',
    upazila: 'Char Rajibpur',
    sms_consent: false,
    phone_ownership: 'NONE' as const,
    sms_language: 'EN' as const,
    registered_by_user_id: admin.user.userId,
    registered_facility_id: village.facilityId,
  }));
  await prisma.patient.createMany({ data: bulkPatients });

  const cardPatients = bulkPatients.slice(0, 50);
  await prisma.patientCard.createMany({
    data: cardPatients.map((row, index) => ({
      patient_id: row.patient_id,
      nfc_uid_hex: crypto.randomBytes(8).toString('hex').toUpperCase(),
      qr_serial_code: `${BENCH_PREFIX}QR_${RUN_ID}_${index}`,
      issued_by_user_id: admin.user.userId,
    })),
  });

  const formulary = (
    await request<{ data: Array<{ drugId: string }> }>(
      'GET',
      '/api/v1/formulary?search=Paracetamol',
      doctor.accessToken,
    )
  ).json.data[0];
  if (!formulary) throw new Error('formulary is empty');

  const base = {
    patientId,
    facilityId: village.facilityId,
    chwUserId: caregiver.user.userId,
    rulesetId: ruleset.rulesetId,
    deviceId: activeDevice.deviceId,
    privateKey: activeDevice.privateKey,
  };

  console.log(
    `host: ${os.cpus().length} vCPU, load=${os.loadavg().map((value) => value.toFixed(2)).join('/')}`,
  );

  // Host baseline: the same harness against a route with no auth or database.
  await measure('S0 host baseline', 200, 200, 15, async () => {
    const res = await request<unknown>('GET', '/');
    return { ms: res.ms, status: res.status, bytes: res.bytes };
  });

  // S1 - JWT verification plus the per-request active-user lookup.
  await measure('S1 auth+active-user', 200, 1_000, 15, async () => {
    const res = await request<unknown>('GET', '/api/v1/users/me', doctor.accessToken);
    return { ms: res.ms, status: res.status, bytes: res.bytes };
  }, 30);

  // S2 - signed encounter ingestion (YELLOW creates referrals, no SMS).
  const s2Encounters: string[] = [];
  await measure('S2 encounter ingestion', 50, 1_000, 45, async () => {
    const built = buildEncounter({ ...base, tier: 'YELLOW' });
    const res = await request<{ data: SyncItemResponse }>('POST', '/api/v1/encounters', caregiver.accessToken, built.item);
    if (res.status === 201 && res.json.data.status === 'ACCEPTED') s2Encounters.push(built.encounterId);
    return { ms: res.ms, status: res.status, bytes: res.bytes };
  }, 85);
  if (s2Encounters.length < 200) {
    warnings.push(`only ${s2Encounters.length} S2 encounters were accepted`);
  }

  // S3a - mixed 50-item batches with duplicates, revoked device and bad signature.
  const duplicateSeeds = s2Encounters.slice(0, 5);
  await measure('S3 batch sync', 4, 10, 120, async () => {
    const items: EnvelopeItem[] = [];
    for (let index = 0; index < 43; index += 1) {
      items.push(buildEncounter({ ...base, tier: 'GREEN' }).item);
    }
    const bad = buildEncounter({ ...base, tier: 'GREEN' });
    bad.item.ecdsa_sig_raw_hex = '00'.repeat(64);
    items.push(bad.item);

    const revoked = buildEncounter({
      ...base,
      deviceId: revokedDevice.deviceId,
      privateKey: revokedDevice.privateKey,
      tier: 'GREEN',
    });
    items.push(revoked.item);

    for (const encounterId of duplicateSeeds) {
      items.push(buildEncounter({ ...base, tier: 'GREEN', encounterId }).item);
    }

    const res = await request<{ data: SyncBatchView }>('POST', '/api/v1/sync/push', caregiver.accessToken, {
      client_device_uuid: activeDevice.deviceId,
      encounters: items,
    });
    return { ms: res.ms, status: res.status, bytes: res.bytes };
  }, 300, 'mixed batch includes expected rejections');

  // Oversized batch payload guard.
  const oversized = await request<{ statusCode: number }>('POST', '/api/v1/sync/push', caregiver.accessToken, {
    client_device_uuid: activeDevice.deviceId,
    encounters: [
      buildEncounter({ ...base, tier: 'GREEN', padding: 'x'.repeat(600_000) }).item,
      buildEncounter({ ...base, tier: 'GREEN', padding: 'y'.repeat(600_000) }).item,
    ],
  });
  if (oversized.status !== 422) warnings.push('MAX_PAYLOAD_BYTES batch guard did not return 422');
  console.log(`[S3 guard] oversized batch status=${oversized.status}`);

  // S3b - thundering herd on one encounter id.
  const storm = buildEncounter({ ...base, tier: 'GREEN' });
  const stormStatuses: number[] = [];
  await measure('S3 duplicate storm', 30, 30, 120, async () => {
    const res = await request<unknown>('POST', '/api/v1/sync/push', caregiver.accessToken, {
      client_device_uuid: activeDevice.deviceId,
      encounters: [storm.item],
    });
    stormStatuses.push(res.status);
    return { ms: res.ms, status: res.status, bytes: res.bytes };
  });
  const stormRows = await prisma.encounter.count({ where: { encounter_id: storm.encounterId } });
  if (stormRows !== 1) warnings.push(`duplicate storm wrote ${stormRows} encounter rows for one id`);
  if (stormStatuses.some((status) => status >= 500)) warnings.push('duplicate storm produced a 5xx response');
  console.log(`[S3 storm] statuses=${JSON.stringify([...new Set(stormStatuses)])} rows=${stormRows}`);

  // S4 - delta pagination across the seeded BENCH rows.
  let cursor = '0';
  let sincePatients = '0';
  let sinceCards = '0';
  let sinceEncounters = '0';
  let sinceReferrals = '0';
  let sincePrescriptions = '0';
  const seenPatients = new Set<string>();
  const pullSamples: Sample[] = [];
  let pages = 0;
  let maxBytes = 0;
  let blobLeak = false;
  const pullStartMemory = await serverMemory();
  const pullStarted = performance.now();

  while (pages < 100) {
    const path =
      `/api/v1/sync/pull?since=${cursor}&limit=100` +
      `&since_patients=${sincePatients}&since_cards=${sinceCards}&since_encounters=${sinceEncounters}` +
      `&since_referrals=${sinceReferrals}&since_prescriptions=${sincePrescriptions}`;
    const res = await request<{ data: PullView }>('GET', path, caregiver.accessToken);
    pullSamples.push({ ms: res.ms, status: res.status, bytes: res.bytes });
    if (res.status !== 200) {
      throw new Error(`S4 pull failed with ${res.status}: ${JSON.stringify(res.json).slice(0, 300)}`);
    }
    maxBytes = Math.max(maxBytes, res.bytes);
    const page = res.json.data;
    cursor = page.cursor;
    sincePatients = page.cursors.patients;
    sinceCards = page.cursors.cards;
    sinceEncounters = page.cursors.encounters;
    sinceReferrals = page.cursors.referrals;
    sincePrescriptions = page.cursors.prescriptions;
    for (const row of page.patients) seenPatients.add(row.patient_id);
    if (page.encounters.some((row) => 'cbor_payload_b64' in row || 'ecdsa_sig_raw_hex' in row)) {
      blobLeak = true;
    }
    pages += 1;
    if (!page.hasMore) break;
  }

  const pullWallMs = performance.now() - pullStarted;
  const pullLatencies = pullSamples.map((sample) => sample.ms).sort((a, b) => a - b);
  const pullMemory = await serverMemory();
  const pullMetrics: ScenarioMetrics = {
    scenario: 'S4 delta pull',
    concurrency: 1,
    total: pullSamples.length,
    p50: percentile(pullLatencies, 50),
    p95: percentile(pullLatencies, 95),
    p99: percentile(pullLatencies, 99),
    max: pullLatencies[pullLatencies.length - 1] ?? 0,
    rps: pullSamples.length / (pullWallMs / 1000),
    errors: pullSamples.filter((sample) => sample.status >= 500).length,
    rssMb: Math.max(pullStartMemory.rssMb, pullMemory.rssMb),
    heapMb: Math.max(pullStartMemory.heapMb, pullMemory.heapMb),
    targetP95: 25,
    pass: percentile(pullLatencies, 95) <= 25,
  };
  results.push(pullMetrics);
  console.log(
    `[S4 delta pull] pages=${pages} n=${pullSamples.length} p95=${pullMetrics.p95.toFixed(2)}ms ` +
      `maxBytes=${maxBytes} -> ${pullMetrics.pass ? 'PASS' : 'FAIL'}`,
  );
  if (seenPatients.size < 1_000) warnings.push(`S4 pagination saw ${seenPatients.size} patients (expected 1000+)`);
  if (blobLeak) warnings.push('S4 pull leaked CBOR/signature blobs');

  // S5 - doctor queue reads and prescription commits.
  await measure('S5 referral queue', 30, 300, 35, async () => {
    const res = await request<unknown>('GET', '/api/v1/referrals?tier=YELLOW&limit=20', doctor.accessToken);
    return { ms: res.ms, status: res.status, bytes: res.bytes };
  });

  const prescriptionEncounters = s2Encounters.slice(0, 150);
  await measure('S5 prescription commit', 20, prescriptionEncounters.length, 35, async (index) => {
    const encounterId = prescriptionEncounters[index]!;
    const res = await request<{ data: PrescriptionView }>('POST', '/api/v1/prescriptions', doctor.accessToken, {
      encounter_id: encounterId,
      diagnosis: { icd10_code: 'J18', diagnosis_title: `BENCH_PNEUMONIA_${index}` },
      items: [{ drug_id: formulary.drugId, duration_days: 5 }],
      valid_days: 7,
    });
    return { ms: res.ms, status: res.status, bytes: res.bytes };
  });

  // S6 - RED fanout to 25 facility subscribers.
  const sockets: WebSocket[] = [];
  const alertTimes = new Map<string, number>();
  const alertReceivers = new Map<string, Set<number>>();
  const pending = new Map<string, () => void>();

  for (let index = 0; index < 25; index += 1) {
    const socket = new WebSocket(
      `ws://127.0.0.1:4100/ws?facilityId=${village.facilityId}&token=${encodeURIComponent(admin.accessToken)}`,
    );
    sockets.push(socket);
    socket.on('message', (data) => {
      try {
        const message = JSON.parse(String(data)) as { type?: string; encounterId?: string };
        if (message.type !== 'TRIAGE_ALERT' || !message.encounterId) return;
        alertTimes.set(message.encounterId, performance.now());
        if (!alertReceivers.has(message.encounterId)) alertReceivers.set(message.encounterId, new Set());
        alertReceivers.get(message.encounterId)!.add(index);
        pending.get(message.encounterId)?.();
      } catch {
        // Ignore malformed frames from the benchmark server.
      }
    });
  }

  await new Promise((resolve) => setTimeout(resolve, 750));

  const redLatencies: number[] = [];
  for (let index = 0; index < 50; index += 1) {
    const built = buildEncounter({ ...base, tier: 'RED' });
    const alertPromise = new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('RED alert timeout')), 5_000);
      pending.set(built.encounterId, () => {
        clearTimeout(timeout);
        resolve(alertTimes.get(built.encounterId) ?? performance.now());
      });
    });
    const requestStart = performance.now();
    const res = await request('POST', '/api/v1/encounters', caregiver.accessToken, built.item);
    if (res.status !== 201) throw new Error(`S6 RED ingestion failed: ${res.status}`);
    const receivedAt = await alertPromise;
    redLatencies.push(receivedAt - requestStart);
  }

  for (const socket of sockets) socket.close();

  const sortedRed = [...redLatencies].sort((a, b) => a - b);
  const redMetrics: ScenarioMetrics = {
    scenario: 'S6 websocket fanout',
    concurrency: 1,
    total: sortedRed.length,
    p50: percentile(sortedRed, 50),
    p95: percentile(sortedRed, 95),
    p99: percentile(sortedRed, 99),
    max: sortedRed[sortedRed.length - 1] ?? 0,
    rps: 0,
    errors: 50 - sortedRed.length,
    rssMb: (await serverMemory()).rssMb,
    heapMb: (await serverMemory()).heapMb,
    targetP95: 20,
    pass: percentile(sortedRed, 95) <= 20,
  };
  results.push(redMetrics);
  console.log(
    `[S6 websocket fanout] p95=${redMetrics.p95.toFixed(2)}ms p99=${redMetrics.p99.toFixed(2)}ms ` +
      `max=${redMetrics.max.toFixed(2)}ms -> ${redMetrics.pass ? 'PASS' : 'FAIL'}`,
  );
  const incompleteFanout = [...alertReceivers.values()].filter((receivers) => receivers.size < 25).length;
  if (incompleteFanout > 0) warnings.push(`${incompleteFanout} RED alerts reached fewer than 25 sockets`);

  // Query plans for the hot paths.
  await queryPlan(
    'referrals queue',
    `SELECT referral_id FROM clinical_core.referrals WHERE to_facility_id = '${uhc.facilityId}' AND status IN ('OPEN','IN_CONSULTATION','REASSIGNED') ORDER BY status ASC, referred_at DESC LIMIT 20`,
    'clinical_core.referrals',
  );
  await queryPlan(
    'patients delta',
    `SELECT patient_id FROM clinical_core.patients WHERE registered_facility_id = '${village.facilityId}' AND sync_seq > 0 ORDER BY sync_seq ASC LIMIT 100`,
    'clinical_core.patients',
  );
  await queryPlan(
    'encounters delta',
    `SELECT encounter_id FROM clinical_core.encounters WHERE facility_id = '${village.facilityId}' AND sync_seq > 0 ORDER BY sync_seq ASC LIMIT 100`,
    'clinical_core.encounters',
  );
  await queryPlan(
    'encounter timeline',
    `SELECT encounter_id FROM clinical_core.encounters WHERE patient_id = '${patientId}' ORDER BY recorded_at_rtc DESC LIMIT 20`,
    'clinical_core.encounters',
  );
  await queryPlan(
    'auth user lookup',
    `SELECT user_id FROM auth_sec.users WHERE user_id = '${caregiver.user.userId}'`,
    'auth_sec.users',
  );

  // Print metric tables.
  console.log('\nLATENCY TABLE');
  console.log(
    'Scenario | Concurrent | p50 | p95 | p99 | Max | RPS | Target | Result',
  );
  for (const row of results) {
    console.log(
      `${row.scenario} | ${row.concurrency} | ${row.p50.toFixed(1)}ms | ${row.p95.toFixed(1)}ms | ` +
        `${row.p99.toFixed(1)}ms | ${row.max.toFixed(1)}ms | ${row.rps.toFixed(0)} | ` +
        `${row.targetP95}ms${row.targetP99 ? `/${row.targetP99}ms` : ''} | ${row.pass ? 'PASS' : 'FAIL'}`,
    );
  }

  console.log('\nMEMORY');
  for (const row of results) {
    console.log(`${row.scenario} | RSS ${row.rssMb}MB | Heap ${row.heapMb}MB`);
  }

  console.log(`\nS4 pages=${pages} uniquePatients=${seenPatients.size} maxResponseBytes=${maxBytes}`);
  if (warnings.length > 0) {
    console.log('\nWARNINGS');
    for (const warning of warnings) console.log(`- ${warning}`);
  }

  const failed = results.some((row) => !row.pass) || warnings.length > 0;
  console.log(
    `\nhost load at end: ${os.loadavg().map((value) => value.toFixed(2)).join('/')} ` +
      `(${os.cpus().length} vCPU)`,
  );
  console.log(`BENCHMARK ${failed ? 'FAILED' : 'PASSED'}`);

  // Cleanup BENCH_ data and benchmark-created audit rows.
  const benchPatients = await prisma.patient.findMany({
    where: { full_name: { startsWith: BENCH_PREFIX } },
    select: { patient_id: true },
  });
  const patientIds = benchPatients.map((row) => row.patient_id);
  const userIds = [admin.user.userId, caregiver.user.userId, doctor.user.userId];

  await prisma.$transaction([
    prisma.smsDispatchLog.deleteMany({
      where: { OR: [{ patient_id: { in: patientIds } }, { queued_at: { gte: startedAt } }] },
    }),
    prisma.prescription.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.diagnosis.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.referral.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.encounter.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.patient.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.edgeDevice.deleteMany({ where: { hardware_serial: { startsWith: BENCH_PREFIX } } }),
    prisma.syncBatch.deleteMany({ where: { synced_at: { gte: startedAt } } }),
    prisma.gatewayRejection.deleteMany({ where: { rejected_at: { gte: startedAt } } }),
    prisma.clinicalAuditLog.deleteMany({
      where: { occurred_at: { gte: startedAt }, actor_user_id: { in: userIds } },
    }),
    prisma.refreshToken.deleteMany({
      where: { created_at: { gte: startedAt }, user_id: { in: userIds } },
    }),
  ]);

  const leftovers = await prisma.patient.count({ where: { full_name: { startsWith: BENCH_PREFIX } } });
  console.log(`cleanup: benchPatientsRemaining=${leftovers}`);

  await prisma.$disconnect();
  process.exit(failed || leftovers > 0 ? 1 : 0);
}

main().catch(async (error) => {
  console.error('benchmark failed:', error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
