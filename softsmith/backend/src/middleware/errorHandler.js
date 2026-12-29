import { AppError } from '../lib/errors.js';

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  // Prisma known constraint errors
  if (err?.code === 'P2002') {
    const target = Array.isArray(err.meta?.target) ? err.meta.target.join(', ') : 'field';
    return res.status(409).json({ error: `Data duplikat pada ${target}.` });
  }
  if (err?.code === 'P2025') {
    return res.status(404).json({ error: 'Data tidak ditemukan.' });
  }

  const status = err?.status || 500;
  if (process.env.NODE_ENV !== 'production') {
    console.error(err);
  } else if (status >= 500) {
    console.error(err?.message || err);
  }

  return res.status(status).json({
    error: status >= 500 ? 'Terjadi kesalahan pada server.' : err.message,
  });
}
