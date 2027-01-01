import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCreatePrescriptionInput,
  executeRapidRxSubmission,
  prescriptionSchema,
  type RapidRxPayload,
} from '../src/lib/rapidRx';

const samplePayload: RapidRxPayload = {
  icd10Code: 'J18.9',
  diagnosisTitle: 'Pneumonia, unspecified',
  followUpDate: '2027-01-07',
  doctorNotes: 'Return immediately if breathless',
  smsNotify: true,
  items: [
    {
      drugId: 'drug-1',
      dosageSchedule: '1+0+1',
      durationDays: 5,
      mealInstruction: 'AFTER_MEAL',
      route: 'ORAL',
    },
  ],
};

test('prescriptionSchema validates ICD-10 format and requires at least one medicine', () => {
  assert.equal(prescriptionSchema.safeParse(samplePayload).success, true);

  assert.equal(
    prescriptionSchema.safeParse({ ...samplePayload, icd10Code: '123-BAD' }).success,
    false,
  );
  assert.equal(
    prescriptionSchema.safeParse({ ...samplePayload, items: [] }).success,
    false,
  );
});

test('buildCreatePrescriptionInput maps fields and sets validDays to 7', () => {
  const input = buildCreatePrescriptionInput('enc-123', samplePayload);
  assert.deepEqual(input, {
    encounterId: 'enc-123',
    diagnosis: {
      icd10Code: 'J18.9',
      diagnosisTitle: 'Pneumonia, unspecified',
      clinicalNotes: 'Return immediately if breathless',
      followUpDate: '2027-01-07',
    },
    items: [
      {
        drugId: 'drug-1',
        dosageSchedule: '1+0+1',
        durationDays: 5,
        route: 'ORAL',
        mealInstruction: 'AFTER_MEAL',
      },
    ],
    doctorNotes: 'Return immediately if breathless',
    validDays: 7,
  });
});

test('executeRapidRxSubmission skips duplicate submissions when alreadyCreated or isPending', async () => {
  let calls = 0;
  const baseArgs = {
    encounterId: 'enc-1',
    patientId: 'pat-1',
    smsConsent: true,
    smsLanguage: 'BN' as const,
    data: samplePayload,
    createPrescription: async () => {
      calls += 1;
      return { prescriptionId: 'rx-1', prescriptionCode: 'RX-0001' };
    },
    dispatchSms: async () => {
      calls += 1;
    },
  };

  assert.deepEqual(
    await executeRapidRxSubmission({ ...baseArgs, alreadyCreated: true, isPending: false }),
    { status: 'skipped' },
  );
  assert.deepEqual(
    await executeRapidRxSubmission({ ...baseArgs, alreadyCreated: false, isPending: true }),
    { status: 'skipped' },
  );
  assert.equal(calls, 0);
});

test('executeRapidRxSubmission returns fieldErrors on create failure and does not dispatch SMS', async () => {
  let smsCalled = false;
  const err = Object.assign(new Error('Validation failed'), {
    details: { icd10_code: 'Invalid ICD-10', items: { message: 'bad item' } },
  });

  const outcome = await executeRapidRxSubmission({
    encounterId: 'enc-1',
    patientId: 'pat-1',
    smsConsent: true,
    smsLanguage: 'EN',
    alreadyCreated: false,
    isPending: false,
    data: samplePayload,
    createPrescription: async () => {
      throw err;
    },
    dispatchSms: async () => {
      smsCalled = true;
    },
  });

  assert.equal(smsCalled, false);
  assert.equal(outcome.status, 'error');
  assert.equal(outcome.error, 'Validation failed');
  assert.equal(outcome.fieldErrors['icd10_code'], 'Invalid ICD-10');
});

test('executeRapidRxSubmission skips SMS without consent and preserves created prescription when SMS fails', async () => {
  let smsCalls = 0;
  const noConsent = await executeRapidRxSubmission({
    encounterId: 'enc-1',
    patientId: 'pat-1',
    smsConsent: false,
    smsLanguage: 'BN',
    alreadyCreated: false,
    isPending: false,
    data: samplePayload,
    createPrescription: async () => ({ prescriptionId: 'rx-1', prescriptionCode: 'RX-0001' }),
    dispatchSms: async () => {
      smsCalls += 1;
    },
  });
  assert.equal(smsCalls, 0);
  assert.deepEqual(noConsent, {
    status: 'created',
    created: { prescriptionId: 'rx-1', prescriptionCode: 'RX-0001' },
    smsError: null,
  });

  const smsFailed = await executeRapidRxSubmission({
    encounterId: 'enc-1',
    patientId: 'pat-1',
    smsConsent: true,
    smsLanguage: 'EN',
    alreadyCreated: false,
    isPending: false,
    data: samplePayload,
    createPrescription: async () => ({ prescriptionId: 'rx-2', prescriptionCode: 'RX-0002' }),
    dispatchSms: async () => {
      throw new Error('Gateway down');
    },
  });
  assert.deepEqual(smsFailed, {
    status: 'created',
    created: { prescriptionId: 'rx-2', prescriptionCode: 'RX-0002' },
    smsError: 'Gateway down',
  });
});
