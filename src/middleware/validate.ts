import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { ValidationError } from '../shared/errors/AppError';

interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

interface FieldIssue {
  location: 'body' | 'query' | 'params';
  field: string;
  message: string;
}

export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req, _res, next) => {
    const issues: FieldIssue[] = [];

    for (const location of ['body', 'query', 'params'] as const) {
      const schema = schemas[location];
      if (!schema) continue;
      const result = schema.safeParse(req[location]);
      if (result.success) {
        // Express 5 makes req.query a getter; redefine to override it.
        Object.defineProperty(req, location, { value: result.data, writable: true, configurable: true, enumerable: true });
      } else {
        for (const issue of result.error.issues) {
          issues.push({ location, field: issue.path.join('.'), message: issue.message });
        }
      }
    }

    next(issues.length > 0 ? new ValidationError('Validation failed', issues) : undefined);
  };
}
