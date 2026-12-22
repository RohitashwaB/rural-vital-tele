'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ReferralSummary, WSAlertMessage } from '@/types';

const WS_BASE = process.env['NEXT_PUBLIC_WS_URL'] ?? '';

interface UseRedAlertSocketOptions {
  facilityId: string;
  onRedAlert?: (referral: ReferralSummary) => void;
  onQueueUpdate?: (queue: { tier: string; count: number }[]) => void;
  enabled?: boolean;
}

export function useRedAlertSocket({ facilityId, onRedAlert, onQueueUpdate, enabled = true }: UseRedAlertSocketOptions) {
  const queryClient = useQueryClient();
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const reconnectAttempts = useRef(0);
  const intentionalCloseRef = useRef(false);
  const [isConnected, setIsConnected] = useState(false);
  const [lastMessage, setLastMessage] = useState<WSAlertMessage | null>(null);

  const connect = useCallback(() => {
    if (!enabled || !facilityId || !WS_BASE) return;

    intentionalCloseRef.current = false;
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = undefined;
    }
    if (wsRef.current) {
      const stale = wsRef.current;
      stale.onclose = null;
      stale.close();
      wsRef.current = null;
    }

    const wsUrl = `${WS_BASE}/alerts/${facilityId}`;

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setIsConnected(true);
        reconnectAttempts.current = 0;
        console.log('[WS] Connected to alert stream');
      };

      ws.onmessage = (event) => {
        try {
          const message: WSAlertMessage = JSON.parse(event.data as string) as WSAlertMessage;
          setLastMessage(message);

          switch (message.type) {
            case 'TRIAGE_ALERT': {
              const tier = message.tier ?? 'RED';
              if (tier === 'RED') {
                const referral: ReferralSummary = message.referral ?? {
                  referralId: message.referralId ?? message.referral_id ?? message.encounterId ?? '',
                  encounterId: message.encounterId ?? '',
                  patientId: message.patientId ?? message.patient_id ?? '',
                  patient: {
                    fullName: 'Critical Patient',
                    ageYears: null,
                    sex: 'UNKNOWN',
                    villageName: '',
                    upazila: '',
                    phoneE164: '',
                  },
                  fromFacility: {
                    facilityId: message.facilityId ?? facilityId,
                    name: 'Referring Facility',
                    tierLevel: '',
                  },
                  toFacility: {
                    facilityId,
                    name: '',
                    tierLevel: '',
                  },
                  assignedDoctorId: null,
                  assignedDoctorName: null,
                  initialTier: 'RED',
                  effectiveTier: 'RED',
                  overrideReason: null,
                  status: 'OPEN',
                  news2TotalScore: message.news2TotalScore ?? message.news2_score ?? 0,
                  referredAt: message.recordedAt ?? message.emittedAt ?? new Date().toISOString(),
                  seenAt: null,
                  resolvedAt: null,
                  syncSeq: '0',
                };
                onRedAlert?.(referral);
              }
              void queryClient.invalidateQueries({ queryKey: ['referral-queue'] });
              break;
            }
            case 'RED_ALERT':
              if (message.referral) {
                onRedAlert?.(message.referral);
                void queryClient.invalidateQueries({ queryKey: ['referral-queue'] });
              }
              break;
            case 'YELLOW_ALERT':
            case 'GREEN_ALERT':
              void queryClient.invalidateQueries({ queryKey: ['referral-queue'] });
              break;
            case 'QUEUE_UPDATE':
              onQueueUpdate?.(message.queue ?? []);
              void queryClient.invalidateQueries({ queryKey: ['referral-queue'] });
              break;
            case 'SYNC_COMPLETE':
              void queryClient.invalidateQueries({ queryKey: ['referral-queue'] });
              break;
            case 'ERROR':
              console.error('[WS] Error:', message.code, message.message);
              break;
          }
        } catch (e) {
          console.error('[WS] Failed to parse message:', e);
        }
      };

      ws.onclose = () => {
        setIsConnected(false);
        console.log('[WS] Disconnected, scheduling reconnect...');

        if (!intentionalCloseRef.current && enabled) {
          const delay = Math.min(1000 * 2 ** reconnectAttempts.current, 30000);
          reconnectAttempts.current += 1;
          reconnectTimeoutRef.current = setTimeout(connect, delay);
        }
      };

      ws.onerror = (error) => {
        console.error('[WS] Error:', error);
      };
    } catch (e) {
      console.error('[WS] Failed to create connection:', e);
      setIsConnected(false);
    }
  }, [facilityId, enabled, onRedAlert, onQueueUpdate, queryClient]);

  const disconnect = useCallback(() => {
    intentionalCloseRef.current = true;
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = undefined;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setIsConnected(false);
  }, []);

  useEffect(() => {
    if (enabled) {
      connect();
    } else {
      disconnect();
    }

    return () => {
      disconnect();
    };
  }, [enabled, connect, disconnect]);

  const sendPing = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'PING' }));
    }
  }, []);

  useEffect(() => {
    const interval = setInterval(sendPing, 30000);
    return () => clearInterval(interval);
  }, [sendPing]);

  return {
    isConnected,
    lastMessage,
    connect,
    disconnect,
  };
}