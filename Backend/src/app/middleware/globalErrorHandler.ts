import type { ErrorRequestHandler, RequestHandler } from 'express';
import { JsonWebTokenError, TokenExpiredError } from 'jsonwebtoken';
import { ZodError } from 'zod';
import { Prisma } from '../../generated/prisma/client';
import { config } from '../config';
import { AppError } from '../utils/AppError';

export const notFound: RequestHandler = (req, res) => {
  res.status(404).json({
    success: false,
    statusCode: 404,
    message: `Route ${req.method} ${req.originalUrl.split('?')[0]} not found`,
    data: null,
    meta: null,
  });
};

function isBodyParserSyntaxError(error: unknown): boolean {
  return (
    error instanceof SyntaxError &&
    'body' in error &&
    typeof (error as SyntaxError & { status?: number }).status === 'number'
  );
}

export const globalErrorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  let statusCode = 500;
  let message = 'Internal server error';
  let details: unknown = null;

  if (error instanceof AppError) {
    statusCode = error.statusCode;
    message = error.message;
    details = error.details ?? null;
  } else if (error instanceof ZodError) {
    statusCode = 422;
    message = 'Validation failed';
    details = error.issues.map((issue) => ({
      path: issue.path.join('.') || '(root)',
      message: issue.message,
    }));
  } else if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      statusCode = 409;
      message = 'A record with the same unique value already exists';
      details = error.meta?.target ?? null;
    } else if (error.code === 'P2003') {
      statusCode = 409;
      message = error.meta?.field_name ? `Related record constraint failed (${String(error.meta.field_name)})` : 'Related record constraint failed';
      details = error.meta?.field_name ?? null;
    } else if (error.code === 'P2025') {
      statusCode = 404;
      message = 'Requested record was not found';
      details = error.meta?.cause ?? null;
    } else {
      statusCode = 400;
      message = 'Database request failed';
      details = { code: error.code };
    }
  } else if (error instanceof Prisma.PrismaClientValidationError) {
    statusCode = 400;
    message = 'Invalid database query payload';
  } else if (isBodyParserSyntaxError(error)) {
    statusCode = 400;
    message = 'Malformed JSON request body';
  } else if (error instanceof TokenExpiredError) {
    statusCode = 401;
    message = 'Token has expired';
  } else if (error instanceof JsonWebTokenError) {
    statusCode = 401;
    message = 'Invalid token';
  }

  if (statusCode >= 500) {
    console.error('[globalErrorHandler]', error);
    if (config.isProduction) {
      message = 'Internal server error';
      details = null;
    }
  }

  res.status(statusCode).json({
    success: false,
    statusCode,
    message,
    data: null,
    meta: { details },
    ...(config.isProduction || statusCode < 500
      ? {}
      : { stack: error instanceof Error ? error.stack : undefined }),
  });
};
