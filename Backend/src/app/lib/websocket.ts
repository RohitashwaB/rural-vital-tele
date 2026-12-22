import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { prisma } from './prisma';
import { ACCESS_COOKIE_NAME, parseCookieHeader } from '../utils/cookies';
import { verifyAccessToken, type AccessTokenClaims, type RoleName } from '../utils/jwt';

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

export interface WsUserRecord {
  user_id: string;
  role: RoleName;
  facility_id: string | null;
  is_active: boolean;
}

export type WsAuthResult =
  | { ok: true; facilityId: string; role: RoleName }
  | { ok: false; code: number; reason: string };

export async function authorizeWsConnection(
  claims: AccessTokenClaims,
  requestedFacility: string | null,
  findUser: (userId: string) => Promise<WsUserRecord | null>,
): Promise<WsAuthResult> {
  const user = await findUser(claims.sub);
  if (!user || !user.is_active) {
    return { ok: false, code: 4401, reason: 'Account is inactive' };
  }
  if (!ALERT_ROLES.includes(user.role)) {
    return { ok: false, code: 4403, reason: 'Forbidden' };
  }
  if (user.role !== 'ADMIN') {
    if (!user.facility_id) {
      return { ok: false, code: 4403, reason: 'Staff account is not assigned to a facility' };
    }
    if (requestedFacility && requestedFacility !== user.facility_id) {
      return { ok: false, code: 4403, reason: 'Facility scope violation' };
    }
    return { ok: true, facilityId: user.facility_id, role: user.role };
  }
  const facilityId = requestedFacility ?? user.facility_id;
  if (!facilityId) {
    return { ok: false, code: 4400, reason: 'facilityId is required' };
  }
  return { ok: true, facilityId, role: user.role };
}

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
      void (async () => {
        const url = new URL(request.url ?? '/ws', 'http://localhost');
        const pathFacility = /^\/ws\/alerts\/([0-9a-fA-F-]{36})\/?$/.exec(url.pathname)?.[1];
        const cookieToken = parseCookieHeader(request.headers.cookie)[ACCESS_COOKIE_NAME] ?? '';
        const token =
          url.searchParams.get('token') ??
          request.headers.authorization?.replace(/^Bearer\s+/i, '') ??
          cookieToken;

        let claims;
        try {
          claims = verifyAccessToken(token, { graceSeconds: 0 });
        } catch {
          socket.close(4401, 'Unauthorized');
          return;
        }

        const requestedFacility =
          url.searchParams.get('facility_id') ??
          url.searchParams.get('facilityId') ??
          pathFacility ??
          null;

        const auth = await authorizeWsConnection(claims, requestedFacility, (id) =>
          prisma.user.findUnique({
            where: { user_id: id },
            select: { user_id: true, role: true, facility_id: true, is_active: true },
          }),
        );
        if (!auth.ok) {
          socket.close(auth.code, auth.reason);
          return;
        }
        if (socket.readyState !== WebSocket.OPEN) return;

        this.clients.set(socket, { facilityId: auth.facilityId, role: auth.role, isAlive: true });

        socket.on('pong', () => {
          const meta = this.clients.get(socket);
          if (meta) meta.isAlive = true;
        });

        socket.on('close', () => this.clients.delete(socket));
        socket.on('error', () => this.clients.delete(socket));

        socket.send(
          JSON.stringify({
            type: 'CONNECTED',
            facilityId: auth.facilityId,
            role: auth.role,
            serverTime: new Date().toISOString(),
          }),
        );
      })().catch(() => {
        socket.close(4500, 'Authentication check failed');
      });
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
