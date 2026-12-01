import type { Response } from 'express';

export interface ResponsePayload<T> {
  statusCode?: number;
  success?: boolean;
  message?: string;
  data?: T;
  meta?: Record<string, unknown> | null;
}

export function sendResponse<T>(res: Response, payload: ResponsePayload<T>): void {
  const {
    statusCode = 200,
    success = statusCode < 400,
    message = success ? 'Success' : 'Request failed',
    data = null,
    meta = null,
  } = payload;

  res.status(statusCode).json({
    success,
    statusCode,
    message,
    data,
    meta,
  });
}
