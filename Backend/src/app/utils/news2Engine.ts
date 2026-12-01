type TriageTierName = 'GREEN' | 'YELLOW' | 'RED';
type AcvpuState = 'ALERT' | 'CONFUSION' | 'VOICE' | 'PAIN' | 'UNRESPONSIVE';

interface News2VitalsInput {
  respiratory_rate_bpm: number;
  spo2_pct: number;
  supplemental_oxygen: boolean;
  consciousness_acvpu: AcvpuState;
  systolic_bp_mmhg: number;
  heart_rate_bpm: number;
  body_temp_c: number;
}

interface News2Thresholds {
  redScoreThreshold: number;
  yellowScoreThreshold: number;
  singleParamRed: boolean;
}

interface News2Subscores {
  resp_subscore: number;
  spo2_subscore: number;
  o2_subscore: number;
  temp_subscore: number;
  sbp_subscore: number;
  hr_subscore: number;
  acvpu_subscore: number;
}

interface TriggeredParam {
  param: string;
  label: string;
  value: number | string | boolean;
  subscore: number;
}

export interface News2Result {
  totalScore: number;
  tier: TriageTierName;
  subscores: News2Subscores;
  triggeredParams: TriggeredParam[];
}

const DEFAULT_NEWS2_THRESHOLDS: News2Thresholds = {
  redScoreThreshold: 7,
  yellowScoreThreshold: 5,
  singleParamRed: true,
};

export function resolveThresholds(raw: unknown): News2Thresholds {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_NEWS2_THRESHOLDS };
  const candidate = raw as Record<string, unknown>;

  const red = Number(candidate.redScoreThreshold ?? candidate.red_score_threshold);
  const yellow = Number(candidate.yellowScoreThreshold ?? candidate.yellow_score_threshold);
  const singleParamRaw =
    candidate.singleParamRed ?? candidate.single_param_red ?? candidate.anyParamScore3IsRed;

  return {
    redScoreThreshold:
      Number.isFinite(red) && red >= 1 && red <= 20
        ? Math.round(red)
        : DEFAULT_NEWS2_THRESHOLDS.redScoreThreshold,
    yellowScoreThreshold:
      Number.isFinite(yellow) && yellow >= 1 && yellow <= 19
        ? Math.round(yellow)
        : DEFAULT_NEWS2_THRESHOLDS.yellowScoreThreshold,
    singleParamRed:
      typeof singleParamRaw === 'boolean'
        ? singleParamRaw
        : DEFAULT_NEWS2_THRESHOLDS.singleParamRed,
  };
}

function scoreRespiratoryRate(value: number): number {
  if (value <= 8) return 3;
  if (value <= 11) return 1;
  if (value <= 20) return 0;
  if (value <= 24) return 2;
  return 3;
}

function scoreSpo2(value: number): number {
  if (value <= 91) return 3;
  if (value <= 93) return 2;
  if (value <= 95) return 1;
  return 0;
}

function scoreSupplementalOxygen(onOxygen: boolean): number {
  return onOxygen ? 2 : 0;
}

function scoreSystolicBp(value: number): number {
  if (value <= 90) return 3;
  if (value <= 100) return 2;
  if (value <= 110) return 1;
  if (value <= 219) return 0;
  return 3;
}

function scoreHeartRate(value: number): number {
  if (value <= 40) return 3;
  if (value <= 50) return 1;
  if (value <= 90) return 0;
  if (value <= 110) return 1;
  if (value <= 130) return 2;
  return 3;
}

function scoreConsciousness(value: AcvpuState): number {
  return value === 'ALERT' ? 0 : 3;
}

function scoreTemperature(value: number): number {
  if (value <= 35.0) return 3;
  if (value <= 36.0) return 1;
  if (value <= 38.0) return 0;
  if (value <= 39.0) return 1;
  return 2;
}

/**
 * Deterministic NEWS2 engine. Identical inputs (and thresholds) always produce
 * the identical score, subscores, triggered parameters and triage tier, which is
 * what allows the cloud gateway to re-compute and reject tampered payloads.
 */
export function computeNews2(
  input: News2VitalsInput,
  thresholds: News2Thresholds = DEFAULT_NEWS2_THRESHOLDS,
): News2Result {
  const requiredNumbers: Array<[keyof News2VitalsInput, number]> = [
    ['respiratory_rate_bpm', input.respiratory_rate_bpm],
    ['spo2_pct', input.spo2_pct],
    ['systolic_bp_mmhg', input.systolic_bp_mmhg],
    ['heart_rate_bpm', input.heart_rate_bpm],
    ['body_temp_c', input.body_temp_c],
  ];

  for (const [name, value] of requiredNumbers) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`NEWS2 input ${name} must be a finite number`);
    }
  }
  if (typeof input.supplemental_oxygen !== 'boolean') {
    throw new Error('NEWS2 input supplemental_oxygen must be a boolean');
  }

  const subscores: News2Subscores = {
    resp_subscore: scoreRespiratoryRate(input.respiratory_rate_bpm),
    spo2_subscore: scoreSpo2(input.spo2_pct),
    o2_subscore: scoreSupplementalOxygen(input.supplemental_oxygen),
    temp_subscore: scoreTemperature(input.body_temp_c),
    sbp_subscore: scoreSystolicBp(input.systolic_bp_mmhg),
    hr_subscore: scoreHeartRate(input.heart_rate_bpm),
    acvpu_subscore: scoreConsciousness(input.consciousness_acvpu),
  };

  const totalScore =
    subscores.resp_subscore +
    subscores.spo2_subscore +
    subscores.o2_subscore +
    subscores.temp_subscore +
    subscores.sbp_subscore +
    subscores.hr_subscore +
    subscores.acvpu_subscore;

  const triggeredParams: TriggeredParam[] = [
    {
      param: 'respiratory_rate_bpm',
      label: 'Respiratory rate',
      value: input.respiratory_rate_bpm,
      subscore: subscores.resp_subscore,
    },
    {
      param: 'spo2_pct',
      label: 'SpO2',
      value: input.spo2_pct,
      subscore: subscores.spo2_subscore,
    },
    {
      param: 'supplemental_oxygen',
      label: 'Supplemental oxygen',
      value: input.supplemental_oxygen,
      subscore: subscores.o2_subscore,
    },
    {
      param: 'body_temp_c',
      label: 'Temperature',
      value: input.body_temp_c,
      subscore: subscores.temp_subscore,
    },
    {
      param: 'systolic_bp_mmhg',
      label: 'Systolic blood pressure',
      value: input.systolic_bp_mmhg,
      subscore: subscores.sbp_subscore,
    },
    {
      param: 'heart_rate_bpm',
      label: 'Heart rate',
      value: input.heart_rate_bpm,
      subscore: subscores.hr_subscore,
    },
    {
      param: 'consciousness_acvpu',
      label: 'Consciousness (ACVPU)',
      value: input.consciousness_acvpu,
      subscore: subscores.acvpu_subscore,
    },
  ].filter((entry) => entry.subscore > 0);

  const anyCritical =
    thresholds.singleParamRed &&
    Object.values(subscores).some((subscore) => subscore >= 3);

  let tier: TriageTierName = 'GREEN';
  if (totalScore >= thresholds.redScoreThreshold || anyCritical) {
    tier = 'RED';
  } else if (totalScore >= thresholds.yellowScoreThreshold) {
    tier = 'YELLOW';
  }

  return { totalScore, tier, subscores, triggeredParams };
}
