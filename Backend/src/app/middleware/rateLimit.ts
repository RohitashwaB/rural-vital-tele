import type { NextFunction, Request, RequestHandler, Response } from 'express';

export interface LoginRateLimiterOptions {
  windowMs?: number;
  maxAccountFailures?: number;
  maxIpFailures?: number;
  maxIpRequestsPerMinute?: number;
  now?: () => number;
}

interface BucketEntry {
  timestamps: number[];
}

function pruneTimestamps(timestamps: number[], cutoff: number): number[] {
  let i = 0;
  while (i < timestamps.length && timestamps[i]! <= cutoff) i += 1;
  return i > 0 ? timestamps.slice(i) : timestamps;
}

function recordHit(
  store: Map<string, BucketEntry>,
  key: string,
  nowMs: number,
  windowMs: number,
): number[] {
  if (store.size > 1000) {
    const cutoff = nowMs - windowMs;
    for (const [k, entry] of store) {
      const next = pruneTimestamps(entry.timestamps, cutoff);
      if (next.length === 0) store.delete(k);
      else entry.timestamps = next;
    }
  }
  const existing = store.get(key);
  const pruned = existing ? pruneTimestamps(existing.timestamps, nowMs - windowMs) : [];
  pruned.push(nowMs);
  store.set(key, { timestamps: pruned });
  return pruned;
}

function checkBucket(
  store: Map<string, BucketEntry>,
  key: string,
  limit: number,
  nowMs: number,
  windowMs: number,
): { blocked: boolean; retryAfterSec: number } {
  const existing = store.get(key);
  if (!existing) return { blocked: false, retryAfterSec: 0 };
  const pruned = pruneTimestamps(existing.timestamps, nowMs - windowMs);
  if (pruned.length === 0) {
    store.delete(key);
    return { blocked: false, retryAfterSec: 0 };
  }
  existing.timestamps = pruned;
  if (pruned.length >= limit) {
    const oldest = pruned[0]!;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    return { blocked: true, retryAfterSec };
  }
  return { blocked: false, retryAfterSec: 0 };
}

function extractIdentifier(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const record = body as Record<string, unknown>;
  const raw = record.identifier ?? record.username ?? record.email ?? record.phone ?? '';
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function sendTooManyRequests(res: Response, retryAfterSec: number, message: string): void {
  res.setHeader('Retry-After', String(retryAfterSec));
  res.status(429).json({
    success: false,
    statusCode: 429,
    message,
    errorSources: [],
    stack: null,
  });
}

export function createLoginRateLimiter(options: LoginRateLimiterOptions = {}): RequestHandler {
  const windowMs = options.windowMs ?? 15 * 60 * 1000;
  const maxAccountFailures = options.maxAccountFailures ?? 5;
  const maxIpFailures = options.maxIpFailures ?? 20;
  const maxIpRequestsPerMinute =
    options.maxIpRequestsPerMinute ?? (process.env.NODE_ENV === 'test' ? 1000 : 60);
  const now = options.now ?? (() => Date.now());
  const reqWindowMs = 60 * 1000;

  const accountFailures = new Map<string, BucketEntry>();
  const ipFailures = new Map<string, BucketEntry>();
  const ipRequests = new Map<string, BucketEntry>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const nowMs = now();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const identifier = extractIdentifier(req.body);
    const accountKey = `${ip}|${identifier}`;

    const reqHits = recordHit(ipRequests, ip, nowMs, reqWindowMs);
    if (reqHits.length > maxIpRequestsPerMinute) {
      const oldest = reqHits[0]!;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + reqWindowMs - nowMs) / 1000));
      sendTooManyRequests(res, retryAfterSec, 'Too many login requests. Please try again shortly.');
      return;
    }

    if (identifier) {
      const acctStatus = checkBucket(accountFailures, accountKey, maxAccountFailures, nowMs, windowMs);
      if (acctStatus.blocked) {
        sendTooManyRequests(
          res,
          acctStatus.retryAfterSec,
          'Too many failed login attempts for this account. Please try again later.',
        );
        return;
      }
    }

    const ipStatus = checkBucket(ipFailures, ip, maxIpFailures, nowMs, windowMs);
    if (ipStatus.blocked) {
      sendTooManyRequests(
        res,
        ipStatus.retryAfterSec,
        'Too many failed login attempts from this address. Please try again later.',
      );
      return;
    }

    res.on('finish', () => {
      const finishedAt = now();
      if (res.statusCode === 200 || res.statusCode === 201) {
        if (identifier) accountFailures.delete(accountKey);
      } else if (res.statusCode === 400 || res.statusCode === 401) {
        if (identifier) recordHit(accountFailures, accountKey, finishedAt, windowMs);
        recordHit(ipFailures, ip, finishedAt, windowMs);
      }
    });

    next();
  };
}
