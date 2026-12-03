import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.ts';

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

export function parseId(raw: string | string[]): number {
  const str = Array.isArray(raw) ? raw[0] : raw;
  const num = Number(str);
  if (!Number.isInteger(num) || num <= 0) {
    const err = new Error(`Invalid numeric ID: "${str}"`);
    (err as any).status = 400;
    throw err;
  }
  return num;
}

export function handleRouteError(err: any, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ZodError) {
    logger.warn('API', `Validation failed on ${req.method} ${req.originalUrl}`, {
      issues: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    });
    res.status(400).json({
      error: 'Validation failed',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }

  const msg = String(err?.message || 'Internal server error');

  if (err?.status && typeof err.status === 'number') {
    logger.warn('API', `${req.method} ${req.originalUrl} -> ${err.status}: ${msg}`);
    res.status(err.status).json({ error: msg });
    return;
  }

  if (msg.includes('UNIQUE constraint failed')) {
    logger.warn('API', `Conflict on ${req.method} ${req.originalUrl}: ${msg}`);
    res.status(409).json({ error: 'A record with that unique value already exists.', details: msg });
    return;
  }

  if (
    msg.includes('FOREIGN KEY constraint failed') ||
    msg.includes('CHECK constraint failed') ||
    msg.includes('Agent model must have type = llm') ||
    msg.includes('System agents cannot be deleted') ||
    msg.includes('Category cycle detected') ||
    msg.includes('Category name cannot be repeated in its own branch')
  ) {
    logger.warn('API', `Constraint error on ${req.method} ${req.originalUrl}: ${msg}`);
    res.status(400).json({ error: msg });
    return;
  }

  logger.error('API', `Unhandled error on ${req.method} ${req.originalUrl}`, err);
  res.status(500).json({ error: msg });
}
