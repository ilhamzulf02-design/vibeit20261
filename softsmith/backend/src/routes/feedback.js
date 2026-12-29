import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/errors.js';
import { authOptional, authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { sendEmail } from '../services/email.service.js';
import { sendTelegramMessage } from '../services/telegram.service.js';

const router = Router();

const feedbackLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Batas kirim saran per jam tercapai. Coba lagi nanti.' },
});

const feedbackSchema = z.object({
  name: z.string().trim().max(80).optional().nullable(),
  email: z.string().trim().email('Email tidak valid').optional().nullable().or(z.literal('')).transform((v) => v || null),
  type: z.enum(['Bug', 'Fitur', 'Lainnya']).default('Lainnya'),
  message: z.string().trim().min(5, 'Pesan minimal 5 karakter').max(1500, 'Pesan maksimal 1500 karakter'),
  website: z.string().optional(), // honeypot field
});

router.post(
  '/',
  feedbackLimiter,
  authOptional,
  validate(feedbackSchema),
  asyncHandler(async (req, res) => {
    // Drop bot submissions silently when honeypot field is filled
    if (req.body.website) {
      return res.status(201).json({ ok: true });
    }

    const feedback = await prisma.feedback.create({
      data: {
        userId: req.user?.id || null,
        storeId: req.user?.storeId || null,
        name: req.body.name || null,
        email: req.body.email || req.user?.email || null,
        type: req.body.type,
        message: req.body.message,
      },
    });

    const summary = [
      `Feedback Baru SoftSmith [${feedback.type}]`,
      `Dari: ${feedback.name || 'Anonim'} (${feedback.email || 'tanpa email'})`,
      `Pesan: ${feedback.message}`,
    ].join('\n');

    // Non-blocking forwarding to developer channels
    Promise.allSettled([
      sendTelegramMessage(summary),
      process.env.DEVELOPER_EMAIL
        ? sendEmail({
            to: process.env.DEVELOPER_EMAIL,
            subject: `Feedback SoftSmith: ${feedback.type}`,
            text: summary,
            html: `<p><strong>Tipe:</strong> ${feedback.type}</p><p><strong>Dari:</strong> ${feedback.name || 'Anonim'} (${feedback.email || '-'})</p><p>${feedback.message}</p>`,
          })
        : Promise.resolve(),
    ]);

    return res.status(201).json({ feedback });
  })
);

router.get(
  '/',
  authRequired,
  asyncHandler(async (req, res) => {
    const items = await prisma.feedback.findMany({
      where: { userId: req.user.id, storeId: req.user.storeId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ items });
  })
);

export default router;
