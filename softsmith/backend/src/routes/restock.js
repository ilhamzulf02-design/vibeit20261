import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { formatDateStr } from '../services/inventory.service.js';

const router = Router();
router.use(authRequired);

const dateStringRegex = /^\d{4}-\d{2}-\d{2}$/;

const restockSchema = z.object({
  productId: z.string().min(1, 'Produk wajib dipilih'),
  qty: z.coerce.number().int().positive('Jumlah restock harus lebih dari 0'),
  restockDate: z.string().trim().regex(dateStringRegex, 'Format tanggal restock harus YYYY-MM-DD').optional(),
  // Accept legacy kodeBatch if an older client sends it, falling back to today
  kodeBatch: z.string().trim().max(60).optional(),
  expiryDate: z.string().optional().nullable().transform((v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00.000Z`) : null)),
  hargaBeli: z.coerce.number().int().min(0, 'Harga beli tidak boleh negatif'),
});

router.post(
  '/',
  validate(restockSchema),
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const { productId, qty, restockDate, kodeBatch, expiryDate, hargaBeli } = req.body;

    const product = await prisma.product.findFirst({
      where: { id: productId, storeId, archivedAt: null },
    });
    if (!product) throw new AppError(404, 'Produk tidak ditemukan atau sudah diarsipkan.');

    const resolvedDateStr =
      restockDate ||
      (kodeBatch && dateStringRegex.test(kodeBatch) ? kodeBatch : formatDateStr(new Date()));
    const restockDateObj = new Date(`${resolvedDateStr}T00:00:00.000Z`);
    if (Number.isNaN(restockDateObj.getTime())) {
      throw new AppError(400, 'Tanggal restock tidak valid.');
    }

    // Batch identity is consistently the restock date (YYYY-MM-DD)
    const batchCode = resolvedDateStr;
    const total = qty * hargaBeli;

    const result = await prisma.$transaction(async (tx) => {
      const batch = await tx.batch.create({
        data: {
          productId,
          kodeBatch: batchCode,
          restockDate: restockDateObj,
          qty,
          expiryDate,
          hargaBeli,
        },
      });
      const restock = await tx.restock.create({
        data: { storeId, productId, batchId: batch.id, qty, hargaBeli, total },
      });
      await tx.stockMovement.create({
        data: { productId, batchId: batch.id, tipe: 'in', qty, refType: 'restock', refId: restock.id },
      });
      await tx.financeEntry.create({
        data: {
          storeId,
          type: 'expense',
          amount: total,
          refType: 'restock',
          refId: restock.id,
          note: `Restock ${product.nama} (${batchCode}) x${qty}`,
        },
      });
      return {
        restock,
        batch: { ...batch, restockDate: resolvedDateStr, kodeBatch: batchCode },
        product: { id: product.id, nama: product.nama, satuan: product.satuan },
      };
    });

    res.status(201).json(result);
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const fromStr = req.query.from ? String(req.query.from).slice(0, 10) : null;
    const toStr = req.query.to ? String(req.query.to).slice(0, 10) : null;

    const where = { storeId };
    if (fromStr || toStr) {
      const from = fromStr ? new Date(`${fromStr}T00:00:00.000Z`) : undefined;
      const to = toStr ? new Date(`${toStr}T23:59:59.999Z`) : undefined;
      const toDateOnly = toStr ? new Date(`${toStr}T00:00:00.000Z`) : undefined;
      where.OR = [
        {
          batch: {
            restockDate: {
              ...(from ? { gte: from } : {}),
              ...(toDateOnly ? { lte: toDateOnly } : {}),
            },
          },
        },
        {
          batch: { restockDate: null },
          createdAt: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        },
      ];
    }

    const items = await prisma.restock.findMany({
      where,
      include: {
        product: { select: { id: true, nama: true, satuan: true, barcode: true } },
        batch: { select: { id: true, kodeBatch: true, restockDate: true, expiryDate: true, qty: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    res.json({
      items: items.map((r) => ({
        ...r,
        batch: {
          ...r.batch,
          restockDate: r.batch.restockDate ? formatDateStr(r.batch.restockDate) : null,
          kodeBatch: r.batch.restockDate ? formatDateStr(r.batch.restockDate) : r.batch.kodeBatch,
        },
      })),
    });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const item = await prisma.restock.findFirst({
      where: { id: req.params.id, storeId: req.user.storeId },
      include: { product: true, batch: true },
    });
    if (!item) throw new AppError(404, 'Riwayat restock tidak ditemukan.');
    res.json({
      item: {
        ...item,
        batch: {
          ...item.batch,
          restockDate: item.batch.restockDate ? formatDateStr(item.batch.restockDate) : null,
          kodeBatch: item.batch.restockDate ? formatDateStr(item.batch.restockDate) : item.batch.kodeBatch,
        },
      },
    });
  })
);

export default router;
