import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prescriptionApi } from '../src/api/prescription.api';
import { referralApi } from '../src/api/referral.api';
import type { FormularyDrug } from '../src/types';

const SAMPLE_DRUGS: FormularyDrug[] = [
  {
    drugId: 'd-1',
    genericName: 'Amoxicillin',
    brandExample: 'Moxacil',
    dosageForm: 'Capsule',
    strengthLabel: '500mg',
    defaultSigCode: '1+1+1',
    isEssentialList: true,
    category: 'Antibiotic',
    bnfCode: '5.1.1.3',
    strength: '500mg',
    form: 'Capsule',
    name: 'Moxacil',
  },
  {
    drugId: 'd-2',
    genericName: 'Paracetamol',
    brandExample: 'Napa',
    dosageForm: 'Tablet',
    strengthLabel: '500mg',
    defaultSigCode: '1+0+1',
    isEssentialList: false,
    category: 'Analgesic',
    bnfCode: '4.7.1',
    strength: '500mg',
    form: 'Tablet',
    name: 'Napa',
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('prescriptionApi.getFormulary caches full list and skips overwriting cache for filtered queries', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const cachedWrites: FormularyDrug[][] = [];
  const cacheDeps = {
    cache: async (drugs: FormularyDrug[]) => {
      cachedWrites.push(drugs);
    },
    getCached: async () => SAMPLE_DRUGS,
  };

  globalThis.fetch = async () =>
    jsonResponse({ success: true, statusCode: 200, message: 'OK', data: SAMPLE_DRUGS });

  const full = await prescriptionApi.getFormulary(undefined, cacheDeps);
  assert.equal(full.length, 2);
  assert.equal(cachedWrites.length, 1);

  const filtered = await prescriptionApi.getFormulary({ search: 'amox' }, cacheDeps);
  assert.equal(filtered.length, 2);
  assert.equal(cachedWrites.length, 1);
});

test('prescriptionApi.getFormulary falls back to filtered cache offline, rethrows 4xx and empty cache', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const cacheDeps = {
    cache: async () => undefined,
    getCached: async () => SAMPLE_DRUGS,
  };

  // Network error -> falls back to cache with local filtering
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const essential = await prescriptionApi.getFormulary({ essentialOnly: true }, cacheDeps);
  assert.deepEqual(essential.map((d) => d.drugId), ['d-1']);
  const searched = await prescriptionApi.getFormulary({ search: 'napa' }, cacheDeps);
  assert.deepEqual(searched.map((d) => d.drugId), ['d-2']);

  // 5xx error -> falls back to cache
  globalThis.fetch = async () =>
    jsonResponse({ success: false, statusCode: 503, code: 'UNAVAILABLE', message: 'Service down' }, 503);
  const on503 = await prescriptionApi.getFormulary(undefined, cacheDeps);
  assert.equal(on503.length, 2);

  // 401/403 -> rethrows rather than masking auth errors
  globalThis.fetch = async () =>
    jsonResponse({ success: false, statusCode: 403, code: 'FORBIDDEN', message: 'Forbidden' }, 403);
  await assert.rejects(() => prescriptionApi.getFormulary(undefined, cacheDeps), /Forbidden/);

  // Empty cache on network failure -> rethrows original error
  globalThis.fetch = async () => {
    throw new TypeError('Offline');
  };
  await assert.rejects(
    () =>
      prescriptionApi.getFormulary(undefined, {
        cache: async () => undefined,
        getCached: async () => [],
      }),
    /Offline/,
  );
});

test('prescriptionApi.createPrescription sends snake_case payload', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let capturedBody: Record<string, unknown> | null = null;
  globalThis.fetch = async (_input, init) => {
    capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return jsonResponse({
      success: true,
      statusCode: 201,
      message: 'Created',
      data: { prescriptionId: 'rx-1', prescriptionCode: 'RX-0001' },
    });
  };

  await prescriptionApi.createPrescription({
    encounterId: 'enc-9',
    diagnosis: {
      icd10Code: 'J18.9',
      diagnosisTitle: 'Pneumonia',
      clinicalNotes: 'Rest',
      followUpDate: '2027-01-07',
    },
    items: [
      {
        drugId: 'd-1',
        dosageSchedule: '1+0+1',
        durationDays: 5,
        route: 'ORAL',
        mealInstruction: 'AFTER_MEAL',
      },
    ],
    doctorNotes: 'Hydrate',
    validDays: 7,
  });

  assert.deepEqual(capturedBody, {
    encounter_id: 'enc-9',
    diagnosis: {
      icd10_code: 'J18.9',
      diagnosis_title: 'Pneumonia',
      clinical_notes: 'Rest',
      follow_up_date: '2027-01-07',
    },
    items: [
      {
        drug_id: 'd-1',
        dosage_schedule: '1+0+1',
        duration_days: 5,
        route: 'ORAL',
        meal_instruction: 'AFTER_MEAL',
      },
    ],
    doctor_notes: 'Hydrate',
    valid_days: 7,
  });
});

test('referralApi.countReferrals sends snake_case assigned_doctor_id query param', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let capturedUrl = '';
  globalThis.fetch = async (input) => {
    capturedUrl = String(input);
    return jsonResponse({ success: true, statusCode: 200, message: 'OK', data: { count: 3 } });
  };

  const res = await referralApi.countReferrals({ assignedDoctorId: 'doc-123' });
  assert.deepEqual(res, { count: 3 });
  assert.match(capturedUrl, /assigned_doctor_id=doc-123/);
  assert.doesNotMatch(capturedUrl, /assignedDoctorId/);
});
