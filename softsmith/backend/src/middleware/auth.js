import { verifyAccessToken } from '../lib/jwt.js';
import { AppError } from '../lib/errors.js';

export function authRequired(req, _res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return next(new AppError(401, 'Token autentikasi diperlukan.'));
  }
  try {
    const payload = verifyAccessToken(header.slice(7));
    req.user = {
      id: payload.sub,
      storeId: payload.storeId,
      role: payload.role,
      email: payload.email,
    };
    return next();
  } catch {
    return next(new AppError(401, 'Sesi berakhir atau token tidak valid.'));
  }
}

export function authOptional(req, _res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return next();
  try {
    const payload = verifyAccessToken(header.slice(7));
    req.user = {
      id: payload.sub,
      storeId: payload.storeId,
      role: payload.role,
      email: payload.email,
    };
  } catch {
    req.user = undefined;
  }
  return next();
}
