'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getAccessToken } from '@/lib/apiClient';
import type { ReferralSummary, WSAlertMessage } from '@/types';

const WS_BASE = process.env['NEXT_PUBLIC_WS_URL'] ?? 'ws://localhost:8080/ws';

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
  const [isConnected, setIsConnected] = useState(false);
  const [lastMessage, setLastMessage] = useState<WSAlertMessage | null>(null);

  const connect = useCallback(() => {
    if (!enabled || !facilityId) return;

    const token = getAccessToken() ?? '';
    const wsUrl = `${WS_BASE}/alerts/${facilityId}${token ? `?token=${token}` : ''}`;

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
              queryClient.setQueryData(['referral-queue'], { referrals: message.queue ?? [], total: (message.queue?.length ?? 0) });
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

        if (enabled) {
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
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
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