'use client';

import { cn } from '@/lib/utils';
import type { Vitals, News2Inputs } from '@/types';

interface VitalsBreakdownGridProps {
  vitals: Vitals;
  news2Inputs?: News2Inputs;
  news2Score?: number;
  showSQI?: boolean;
}

const VITAL_CONFIG = [
  { key: 'spo2_pct', label: 'SpO₂', unit: '%', icon: '🫁', color: 'text-blue-400', source: 'vitals' as const },
  { key: 'heart_rate_bpm', label: 'HR', unit: 'bpm', icon: '❤️', color: 'text-red-400', source: 'vitals' as const },
  { key: 'body_temp_c', label: 'Temp', unit: '°C', icon: '🌡️', color: 'text-orange-400', source: 'vitals' as const },
  { key: 'systolic_bp_mmhg', label: 'BP', unit: 'mmHg', icon: '💓', color: 'text-purple-400', subKey: 'diastolic_bp_mmhg', subLabel: '/', source: 'vitals' as const },
  { key: 'respiratory_rate_bpm', label: 'RR', unit: '/min', icon: '🫁', color: 'text-green-400', source: 'news2Inputs' as const },
  { key: 'consciousness_acvpu', label: 'ACVPU', unit: '', icon: '🧠', color: 'text-indigo-400', source: 'news2Inputs' as const },
  { key: 'supplemental_oxygen', label: 'O₂', unit: '', icon: '💨', color: 'text-cyan-400', source: 'news2Inputs' as const },
] as const;

export function VitalsBreakdownGrid({ vitals, news2Inputs }: VitalsBreakdownGridProps) {
  const getValue = (config: typeof VITAL_CONFIG[number]) => {
    const sourceObj = config.source === 'vitals' ? vitals : news2Inputs;
    if (!sourceObj) return '-';
    const val = sourceObj[config.key as keyof typeof sourceObj];
    return val ?? '-';
  };

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {VITAL_CONFIG.map((config) => {
        const value = getValue(config);

        if (config.key === 'systolic_bp_mmhg') {
          const bpDia = vitals.diastolic_bp_mmhg;
          return (
            <div key={config.key} className="bg-surface-container border border-outline rounded-lg p-gutter-lg">
              <div className="flex items-center gap-gutter-sm text-on-surface-variant mb-gutter-sm">
                <span className={cn('text-xl', config.color)}>{config.icon}</span>
                <span className="font-medium text-on-surface">{config.label}</span>
              </div>
              <div className="flex items-baseline gap-gutter-xs">
                <span className="text-2xl font-bold text-on-surface">{value}</span>
                <span className="text-on-surface-variant">{config.subLabel}</span>
                <span className="text-xl font-semibold text-on-surface">{bpDia}</span>
                <span className="text-sm text-on-surface-variant ml-auto">{config.unit}</span>
              </div>
            </div>
          );
        }

        if (config.key === 'consciousness_acvpu') {
          const acvpuLabels: Record<string, string> = {
            ALERT: 'Alert',
            CONFUSION: 'Confusion',
            VOICE: 'Voice',
            PAIN: 'Pain',
            UNRESPONSIVE: 'Unresponsive',
          };
          return (
            <div key={config.key} className="bg-surface-container border border-outline rounded-lg p-gutter-lg">
              <div className="flex items-center gap-gutter-sm text-on-surface-variant mb-gutter-sm">
                <span className={cn('text-xl', config.color)}>{config.icon}</span>
                <span className="font-medium text-on-surface">{config.label}</span>
              </div>
              <div className="flex items-baseline gap-gutter-sm">
                <span className="text-2xl font-bold text-on-surface">{value}</span>
                <span className="text-sm text-on-surface-variant">{acvpuLabels[value as string] || ''}</span>
              </div>
            </div>
          );
        }

        if (config.key === 'supplemental_oxygen') {
          const boolValue = value === true || value === 1 || (typeof value === 'string' && value.toLowerCase() === 'true');
          return (
            <div key={config.key} className="bg-surface-container border border-outline rounded-lg p-gutter-lg">
              <div className="flex items-center gap-gutter-sm text-on-surface-variant mb-gutter-sm">
                <span className={cn('text-xl', config.color)}>{config.icon}</span>
                <span className="font-medium text-on-surface">{config.label}</span>
              </div>
              <div className="flex items-center gap-gutter-sm">
                <span className={cn(
                  'text-2xl font-bold',
                  boolValue ? 'text-news2-red' : 'text-news2-green'
                )}>
                  {boolValue ? 'Yes' : 'No'}
                </span>
              </div>
            </div>
          );
        }

        return (
          <div key={config.key} className="bg-surface-container border border-outline rounded-lg p-gutter-lg">
            <div className="flex items-center gap-gutter-sm text-on-surface-variant mb-gutter-sm">
              <span className={cn('text-xl', config.color)}>{config.icon}</span>
              <span className="font-medium text-on-surface">{config.label}</span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-bold text-on-surface">{value}</span>
              <span className="text-sm text-on-surface-variant">{config.unit}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}