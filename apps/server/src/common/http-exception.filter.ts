import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ErrorResponse } from '@fena/shared';
import type { Response } from 'express';
import { DomainError } from '../modules/orders/domain/errors.js';
import { SQLSTATE, sqlStateOf } from '../infrastructure/prisma/db-errors.js';
import { AppError, HTTP_STATUS_BY_CODE } from './errors.js';

interface Mapped {
  status: number;
  body: ErrorResponse;
}

/**
 * Every error leaves the API as `{ code, message, details? }`.
 * Known errors keep their message; anything unexpected becomes a generic 500
 * and is logged with its stack: internals never reach the client.
 */
export function mapException(exception: unknown): Mapped {
  if (exception instanceof DomainError || exception instanceof AppError) {
    return {
      status: HTTP_STATUS_BY_CODE[exception.code] ?? 500,
      body: { code: exception.code, message: exception.message, details: exception.details },
    };
  }

  // Unique violations and transient concurrency aborts are "retry" conflicts.
  // CHECK violations are deliberately NOT mapped: they mean a bug the DB caught → 500 + log.
  switch (sqlStateOf(exception)) {
    case SQLSTATE.uniqueViolation:
      return conflict('conflict', 'The resource was modified concurrently, please retry');
    case SQLSTATE.serializationFailure:
    case SQLSTATE.deadlockDetected:
      return conflict('concurrent_update', 'Concurrent update detected, please retry');
  }

  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const response = exception.getResponse();
    const body =
      typeof response === 'object' && response !== null && 'code' in response
        ? (response as ErrorResponse)
        : { code: httpCode(status), message: exception.message };
    return { status, body };
  }

  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    body: { code: 'internal_error', message: 'Something went wrong' },
  };
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const { status, body } = mapException(exception);
    if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }
    host.switchToHttp().getResponse<Response>().status(status).json(body);
  }
}

function conflict(code: 'conflict' | 'concurrent_update', message: string): Mapped {
  return { status: HttpStatus.CONFLICT, body: { code, message } };
}

function httpCode(status: number): string {
  const name = HttpStatus[status];
  return typeof name === 'string' ? name.toLowerCase() : 'http_error';
}
