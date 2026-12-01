'use client';

import { cn } from '@/lib/utils';
import { calculateNews2Score } from '@/lib/webCryptoVerifier';
import type { VitalsWithSQI } from '@/types';

interface VitalsBreakdownGridProps {
  vitals: VitalsWithSQI;
  news2Score?: number;
  showSQI?: boolean;
}

const VITAL_CONFIG = [
  { key: 'spo2', label: 'SpO₂', unit: '%', icon: '🫁', color: 'text-blue-400' },
  { key: 'hr', label: 'HR', unit: 'bpm', icon: '❤️', color: 'text-red-400' },
  { key: 'temp', label: 'Temp', unit: '°C', icon: '🌡️', color: 'text-orange-400' },
  { key: 'bpSys', label: 'BP', unit: 'mmHg', icon: '💓', color: 'text-purple-400', subKey: 'bpDia', subLabel: '/' },
  { key: 'rr', label: 'RR', unit: '/min', icon: '🫁', color: 'text-green-400' },
  { key: 'acvpu', label: 'ACVPU', unit: '', icon: '🧠', color: 'text-indigo-400' },
  { key: 'o2Therapy', label: 'O₂', unit: '', icon: '💨', color: 'text-cyan-400' },
] as const;

export function VitalsBreakdownGrid({ vitals, news2Score, showSQI = true }: VitalsBreakdownGridProps) {
  const score = news2Score ?? calculateNews2Score(vitals);

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {VITAL_CONFIG.map((config) => {
        const value = vitals[config.key as keyof Omit<VitalsWithSQI, 'sqi'>] as string | number | boolean;
        const sqi = showSQI && 'sqi' in vitals ? vitals.sqi[config.key as keyof typeof vitals.sqi] : undefined;

        if (config.key === 'bpSys') {
          const bpDia = vitals.bpDia;
          return (
            <div key={config.key} className="bg-slate-800/50 border border-slate-700 rounded-xl p-4">
              <div className="flex items-center gap-2 text-slate-400 mb-2">
                <span className={cn('text-xl', config.color)}>{config.icon}</span>
                <span className="font-medium text-white">{config.label}</span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="text-2xl font-bold text-white">{value}</span>
                <span className="text-slate-500">{config.subLabel}</span>
                <span className="text-xl font-semibold text-white">{bpDia}</span>
                <span className="text-sm text-slate-500 ml-auto">{config.unit}</span>
              </div>
              {sqi !== undefined && (
                <div className="mt-2 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-deep-teal transition-all duration-300"
                    style={{ width: `${sqi}%` }}
                  />
                </div>
              )}
            </div>
          );
        }

        if (config.key === 'acvpu') {
          const acvpuLabels: Record<string, string> = {
            A: 'Alert',
            C: 'Confusion',
            V: 'Voice',
            P: 'Pain',
            U: 'Unresponsive',
          };
          return (
            <div key={config.key} className="bg-slate-800/50 border border-slate-700 rounded-xl p-4">
              <div className="flex items-center gap-2 text-slate-400 mb-2">
                <span className={cn('text-xl', config.color)}>{config.icon}</span>
                <span className="font-medium text-white">{config.label}</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-white">{value}</span>
                <span className="text-sm text-slate-500">{acvpuLabels[value as string] || ''}</span>
              </div>
              {sqi !== undefined && (
                <div className="mt-2 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-deep-teal transition-all duration-300"
                    style={{ width: `${sqi}%` }}
                  />
                </div>
              )}
            </div>
          );
        }

        if (config.key === 'o2Therapy') {
          return (
            <div key={config.key} className="bg-slate-800/50 border border-slate-700 rounded-xl p-4">
              <div className="flex items-center gap-2 text-slate-400 mb-2">
                <span className={cn('text-xl', config.color)}>{config.icon}</span>
                <span className="font-medium text-white">{config.label}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className={cn(
                  'text-2xl font-bold',
                  value ? 'text-news2-red' : 'text-news2-green'
                )}>
                  {value ? 'Yes' : 'No'}
                </span>
              </div>
            </div>
          );
        }

        return (
          <div key={config.key} className="bg-slate-800/50 border border-slate-700 rounded-xl p-4">
            <div className="flex items-center gap-2 text-slate-400 mb-2">
              <span className={cn('text-xl', config.color)}>{config.icon}</span>
              <span className="font-medium text-white">{config.label}</span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">{value}</span>
              <span className="text-sm text-slate-500">{config.unit}</span>
            </div>
            {sqi !== undefined && (
              <div className="mt-2 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-deep-teal transition-all duration-300"
                  style={{ width: `${sqi}%` }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}