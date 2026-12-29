import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import {
  refreshExpiresAt,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../lib/jwt.js';
import { validate } from '../middleware/validate.js';
import { authRequired } from '../middleware/auth.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Terlalu banyak percobaan. Coba lagi 1 menit lagi.' },
});

const registerSchema = z.object({
  nama: z.string().trim().min(2, 'Nama minimal 2 karakter').max(80).optional(),
  namaUsaha: z.string().trim().min(2, 'Nama usaha minimal 2 karakter').max(100),
  email: z.string().trim().email('Format email tidak valid').toLowerCase(),
  password: z.string().min(8, 'Password minimal 8 karakter').max(100),
});

const loginSchema = z.object({
  email: z.string().trim().email('Format email tidak valid').toLowerCase(),
  password: z.string().min(1, 'Password wajib diisi'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token wajib diisi'),
});

function sanitizeUser(user) {
  return {
    id: user.id,
    nama: user.nama,
    email: user.email,
    role: user.role,
    storeId: user.storeId,
    store: user.store
      ? {
          id: user.store.id,
          namaUsaha: user.store.namaUsaha,
          alamat: user.store.alamat,
          telepon: user.store.telepon,
        }
      : undefined,
  };
}

router.post(
  '/register',
  authLimiter,
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const { namaUsaha, email, password } = req.body;
    const nama = req.body.nama || namaUsaha;

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw new AppError(409, 'Email sudah terdaftar.');

    const passwordHash = await bcrypt.hash(password, 10);
    const result = await prisma.$transaction(async (tx) => {
      const store = await tx.store.create({
        data: {
          namaUsaha,
          alertSetting: { create: { lowStockThreshold: 10, expiryDaysThreshold: 30, maxDiscountPercent: 100 } },
        },
      });
      const user = await tx.user.create({
        data: { nama, email, passwordHash, storeId: store.id, role: 'owner' },
        include: { store: true },
      });
      const accessToken = signAccessToken(user);
      const refreshToken = signRefreshToken(user);
      await tx.refreshToken.create({
        data: { userId: user.id, token: refreshToken, expiresAt: refreshExpiresAt() },
      });
      return { user, accessToken, refreshToken };
    });

    res.status(201).json({
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      user: sanitizeUser(result.user),
    });
  })
);

router.post(
  '/login',
  authLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    const user = await prisma.user.findUnique({ where: { email }, include: { store: true } });
    if (!user) throw new AppError(401, 'Email atau password salah.');

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) throw new AppError(401, 'Email atau password salah.');

    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);
    await prisma.refreshToken.create({
      data: { userId: user.id, token: refreshToken, expiresAt: refreshExpiresAt() },
    });

    res.json({ accessToken, refreshToken, user: sanitizeUser(user) });
  })
);

router.post(
  '/refresh',
  validate(refreshSchema),
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body;
    let payload;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      throw new AppError(401, 'Refresh token tidak valid atau kedaluwarsa.');
    }

    const stored = await prisma.refreshToken.findUnique({ where: { token: refreshToken } });
    if (!stored || stored.revoked || stored.expiresAt < new Date()) {
      throw new AppError(401, 'Refresh token sudah dicabut atau kedaluwarsa.');
    }

    const user = await prisma.user.findUnique({ where: { id: payload.sub }, include: { store: true } });
    if (!user) throw new AppError(401, 'Akun tidak ditemukan.');

    // Rotate refresh token
    const newAccessToken = signAccessToken(user);
    const newRefreshToken = signRefreshToken(user);
    await prisma.$transaction([
      prisma.refreshToken.update({ where: { id: stored.id }, data: { revoked: true } }),
      prisma.refreshToken.create({
        data: { userId: user.id, token: newRefreshToken, expiresAt: refreshExpiresAt() },
      }),
    ]);

    res.json({ accessToken: newAccessToken, refreshToken: newRefreshToken, user: sanitizeUser(user) });
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const refreshToken = req.body?.refreshToken;
    if (refreshToken && typeof refreshToken === 'string') {
      await prisma.refreshToken.updateMany({
        where: { token: refreshToken },
        data: { revoked: true },
      });
    }
    res.json({ ok: true });
  })
);

router.get(
  '/me',
  authRequired,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { store: true },
    });
    if (!user) throw new AppError(404, 'Akun tidak ditemukan.');
    res.json({ user: sanitizeUser(user) });
  })
);

export default router;
