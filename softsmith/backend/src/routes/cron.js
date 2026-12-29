import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { generateDailyNotificationsForStore } from '../services/alert.service.js';
import { sendEmail } from '../services/email.service.js';

const router = Router();

async function runExpiryCheck(req, res) {
  const secret = process.env.CRON_SECRET;
  const provided = req.headers['x-cron-secret'];
  if (!secret || provided !== secret) {
    throw new AppError(401, 'Secret cron tidak valid.');
  }

  const stores = await prisma.store.findMany({
    include: { users: { select: { email: true, nama: true }, take: 1 } },
  });

  let generated = 0;
  let emailed = 0;
  for (const store of stores) {
    const result = await generateDailyNotificationsForStore(store.id);
    generated += result.generated;
    const owner = store.users[0];
    if (result.created.length > 0 && owner?.email) {
      const listHtml = result.created.map((n) => `<li>${n.message}</li>`).join('');
      const emailRes = await sendEmail({
        to: owner.email,
        subject: `Peringatan Stok & Kedaluwarsa: ${store.namaUsaha}`,
        html: `<p>Halo ${owner.nama}, ada ${result.created.length} peringatan baru untuk toko Anda:</p><ul>${listHtml}</ul>`,
        text: result.created.map((n) => `- ${n.message}`).join('\n'),
      });
      if (emailRes.sent) emailed += 1;
    }
  }

  res.json({ generated, emailed, storesChecked: stores.length });
}

router.post('/check-expiry', asyncHandler(runExpiryCheck));
router.get('/check-expiry', asyncHandler(runExpiryCheck));

export default router;
