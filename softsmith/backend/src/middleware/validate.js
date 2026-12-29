import { AppError } from '../lib/errors.js';

export function validate(schema, source = 'body') {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req[source]);
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => ({
        field: i.path.join('.'),
        message: i.message,
      }));
      return next(new AppError(400, details[0]?.message || 'Data tidak valid.', details));
    }
    req[source] = parsed.data;
    return next();
  };
}
