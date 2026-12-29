import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { runAiChat, sanitizeUserMessage } from '../services/ai.service.js';

const router = Router();
router.use(authRequired);

const aiHourLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => req.user?.id || req.ip,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Batas pertanyaan AI per jam (20) tercapai. Coba lagi nanti.' },
});

const aiDayLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: 50,
  keyGenerator: (req) => req.user?.id || req.ip,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Batas pertanyaan AI harian (50) tercapai. Coba lagi besok.' },
});

const chatSchema = z.object({
  message: z.string().trim().min(1, 'Pesan tidak boleh kosong').max(1000, 'Pesan maksimal 1000 karakter'),
  conversationId: z.string().optional().nullable(),
});

router.post(
  '/chat',
  aiHourLimiter,
  aiDayLimiter,
  validate(chatSchema),
  asyncHandler(async (req, res) => {
    const { id: userId, storeId } = req.user;
    const cleanMessage = sanitizeUserMessage(req.body.message);
    if (!cleanMessage) throw new AppError(400, 'Pesan tidak valid.');

    let conversation = null;
    if (req.body.conversationId) {
      conversation = await prisma.aiConversation.findFirst({
        where: { id: req.body.conversationId, userId, storeId },
      });
      if (!conversation) throw new AppError(404, 'Percakapan tidak ditemukan.');
    } else {
      conversation = await prisma.aiConversation.create({
        data: { userId, storeId, title: cleanMessage.slice(0, 60) },
      });
    }

    const history = await prisma.aiMessage.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'asc' },
      take: 12,
    });

    await prisma.aiMessage.create({
      data: { conversationId: conversation.id, role: 'user', content: cleanMessage, tokens: 0 },
    });

    const aiResult = await runAiChat({ storeId, message: cleanMessage, history });

    await prisma.aiMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'assistant',
        content: aiResult.reply,
        tokens: aiResult.tokens,
      },
    });

    res.json({
      conversationId: conversation.id,
      reply: aiResult.reply,
      tokens: aiResult.tokens,
      disclaimer: aiResult.disclaimer,
    });
  })
);

router.get(
  '/conversations',
  asyncHandler(async (req, res) => {
    const items = await prisma.aiConversation.findMany({
      where: { userId: req.user.id, storeId: req.user.storeId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json({ items });
  })
);

router.get(
  '/conversations/:id',
  asyncHandler(async (req, res) => {
    const conversation = await prisma.aiConversation.findFirst({
      where: { id: req.params.id, userId: req.user.id, storeId: req.user.storeId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!conversation) throw new AppError(404, 'Percakapan tidak ditemukan.');
    res.json({ conversation });
  })
);

router.delete(
  '/conversations/:id',
  asyncHandler(async (req, res) => {
    const existing = await prisma.aiConversation.findFirst({
      where: { id: req.params.id, userId: req.user.id, storeId: req.user.storeId },
    });
    if (!existing) throw new AppError(404, 'Percakapan tidak ditemukan.');
    await prisma.aiConversation.delete({ where: { id: existing.id } });
    res.json({ ok: true });
  })
);

export default router;
