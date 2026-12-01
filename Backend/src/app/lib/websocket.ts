import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyAccessToken, type RoleName } from '../utils/jwt';

export interface TriageAlertPayload {
  type: 'TRIAGE_ALERT';
  event?: 'NEW_RED_REFERRAL';
  encounterId: string;
  patientId: string;
  facilityId: string;
  tier: 'GREEN' | 'YELLOW' | 'RED';
  news2TotalScore: number;
  news2_score?: number;
  triggeredParams: unknown;
  vitals?: unknown;
  recordedAt: string;
  referralId?: string | null;
  referral_id?: string | null;
  patient_id?: string;
  emittedAt: string;
}

interface ClientMetadata {
  facilityId: string | null;
  role: RoleName;
  isAlive: boolean;
}

const ALERT_ROLES: RoleName[] = ['ADMIN', 'DOCTOR', 'CAREGIVER'];

class WebSocketManager {
  private wss: WebSocketServer | null = null;
  private readonly clients = new Map<WebSocket, ClientMetadata>();
  private heartbeat: NodeJS.Timeout | null = null;

  init(server: Server): void {
    if (this.wss) return;

    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request, socket, head) => {
      const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
      const supported = pathname === '/ws' || pathname === '/ws/alerts' || pathname.startsWith('/ws/alerts/');
      if (!supported) {
        socket.destroy();
        return;
      }
      this.wss!.handleUpgrade(request, socket, head, (ws) => {
        this.wss!.emit('connection', ws, request);
      });
    });

    this.wss.on('connection', (socket, request) => {
      const url = new URL(request.url ?? '/ws', 'http://localhost');
      const pathFacility = /^\/ws\/alerts\/([0-9a-fA-F-]{36})\/?$/.exec(url.pathname)?.[1];
      const token =
        url.searchParams.get('token') ??
        request.headers.authorization?.replace(/^Bearer\s+/i, '') ??
        '';

      let claims;
      try {
        claims = verifyAccessToken(token, { graceSeconds: 0 });
      } catch {
        socket.close(4401, 'Unauthorized');
        return;
      }

      if (!ALERT_ROLES.includes(claims.role)) {
        socket.close(4403, 'Forbidden');
        return;
      }

      const requestedFacility =
        url.searchParams.get('facility_id') ??
        url.searchParams.get('facilityId') ??
        pathFacility ??
        null;
      const facilityId = requestedFacility ?? claims.facilityId;
      if (!facilityId) {
        socket.close(4400, 'facilityId is required');
        return;
      }
      if (
        claims.role !== 'ADMIN' &&
        claims.facilityId !== null &&
        claims.facilityId !== facilityId
      ) {
        socket.close(4403, 'Facility scope violation');
        return;
      }

      this.clients.set(socket, { facilityId, role: claims.role, isAlive: true });

      socket.on('pong', () => {
        const meta = this.clients.get(socket);
        if (meta) meta.isAlive = true;
      });

      socket.on('close', () => this.clients.delete(socket));
      socket.on('error', () => this.clients.delete(socket));

      socket.send(
        JSON.stringify({
          type: 'CONNECTED',
          facilityId,
          role: claims.role,
          serverTime: new Date().toISOString(),
        }),
      );
    });

    this.heartbeat = setInterval(() => {
      for (const [socket, meta] of this.clients) {
        if (!meta.isAlive) {
          this.clients.delete(socket);
          socket.terminate();
          continue;
        }
        meta.isAlive = false;
        try {
          socket.ping();
        } catch {
          this.clients.delete(socket);
        }
      }
    }, 30_000);

    this.heartbeat.unref?.();
  }

  broadcastTriageAlert(facilityId: string, payload: Omit<TriageAlertPayload, 'type' | 'emittedAt'>): void {
    const message: TriageAlertPayload = {
      ...payload,
      type: 'TRIAGE_ALERT',
      event: 'NEW_RED_REFERRAL',
      patient_id: payload.patientId,
      referral_id: payload.referralId ?? null,
      news2_score: payload.news2TotalScore,
      vitals: payload.vitals ?? null,
      emittedAt: new Date().toISOString(),
    };
    const serialized = JSON.stringify(message);

    for (const [socket, meta] of this.clients) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const isTargetFacility = meta.facilityId === facilityId;
      const isAdmin = meta.role === 'ADMIN';
      if (!isTargetFacility && !isAdmin) continue;
      try {
        socket.send(serialized);
      } catch {
        this.clients.delete(socket);
      }
    }
  }

  get connectionCount(): number {
    return this.clients.size;
  }

  async close(): Promise<void> {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
    for (const socket of this.clients.keys()) {
      try {
        socket.close(1001, 'Server shutting down');
      } catch {
        socket.terminate();
      }
    }
    this.clients.clear();
    if (this.wss) {
      await new Promise<void>((resolve) => this.wss!.close(() => resolve()));
      this.wss = null;
    }
  }
}

export const wsManager = new WebSocketManager();
