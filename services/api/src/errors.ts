import type { ErrorRequestHandler } from 'express';

export const ERROR_CODES = [
  'ENTRY_CLOSED',
  'ROUND_NOT_FOUND',
  'FORTUNE_NOT_FOUND',
  'INVALID_CHOICE',
  'INVALID_PLAYER',
  'ALREADY_PICKED',
  'PICK_IN_PROGRESS',
  'PAYMENT_REPLAYED',
  'PAYMENT_NOT_SETTLED',
  'GHOST_PAUSED',
  'INVALID_HORIZON',
  'INVALID_LIMIT',
  'UPSTREAM_UNAVAILABLE',
  'INTERNAL',
  'NOT_FOUND',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly hint: string,
    readonly paid: boolean = false,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, hint: err.hint, ...(err.paid ? { paid: true } : {}) } });
    return;
  }
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status < 500) {
    res.status(status).json({
      error: {
        code: 'INTERNAL',
        message: 'The request body could not be read.',
        hint: 'Send valid JSON with a Content-Type of application/json.',
      },
    });
    return;
  }
  console.error(err);
  res.status(500).json({
    error: {
      code: 'INTERNAL',
      message: 'The API hit an unexpected error.',
      hint: 'Retry in a few seconds. If it keeps failing, check the API logs.',
    },
  });
};
