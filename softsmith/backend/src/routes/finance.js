import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { computeProfitSummary } from '../services/inventory.service.js';

const router = Router();
router.use(authRequired);

const opCostSchema = z.object({
  kategori: z.string().trim().min(1, 'Kategori wajib diisi').max(60),
  amount: z.coerce.number().int().min(0, 'Nominal tidak boleh negatif'),
  tanggal: z.string().min(1, 'Tanggal wajib diisi'),
  catatan: z.string().trim().max(240).optional().nullable(),
});

function dateRange(fromStr, toStr) {
  const from = fromStr ? new Date(String(fromStr)) : null;
  const to = toStr ? new Date(String(toStr)) : null;
  if (to) to.setUTCHours(23, 59, 59, 999);
  if (!from && !to) return undefined;
  return { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
}

router.get(
  '/finance',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const type = String(req.query.type || '');
    const search = String(req.query.search || '').trim();
    const createdAt = dateRange(req.query.from, req.query.to);
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));

    const where = { storeId };
    if (type === 'income' || type === 'expense') where.type = type;
    if (createdAt) where.createdAt = createdAt;
    if (search) where.note = { contains: search, mode: 'insensitive' };

    const [total, items] = await Promise.all([
      prisma.financeEntry.count({ where }),
      prisma.financeEntry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    res.json({
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

router.get(
  '/finance/summary',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const range = dateRange(req.query.from, req.query.to);

    const [sales, restocks, opCosts] = await Promise.all([
      prisma.sale.findMany({ where: { storeId, ...(range ? { createdAt: range } : {}) } }),
      prisma.restock.findMany({ where: { storeId, ...(range ? { createdAt: range } : {}) } }),
      prisma.operationalCost.findMany({ where: { storeId, ...(range ? { tanggal: range } : {}) } }),
    ]);

    const revenue = sales.reduce((s, x) => s + x.total, 0);
    const hpp = sales.reduce((s, x) => s + x.totalCost, 0);
    const restockExpense = restocks.reduce((s, x) => s + x.total, 0);
    const operationalCost = opCosts.reduce((s, x) => s + x.amount, 0);

    res.json({
      transactionCount: sales.length,
      ...computeProfitSummary({ revenue, hpp, operationalCost, restockExpense }),
    });
  })
);

router.get(
  '/operational-costs',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const range = dateRange(req.query.from, req.query.to);
    const items = await prisma.operationalCost.findMany({
      where: { storeId, ...(range ? { tanggal: range } : {}) },
      orderBy: { tanggal: 'desc' },
    });
    res.json({ items });
  })
);

router.post(
  '/operational-costs',
  validate(opCostSchema),
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const { kategori, amount, tanggal, catatan } = req.body;
    const costDate = new Date(tanggal);

    const item = await prisma.$transaction(async (tx) => {
      const created = await tx.operationalCost.create({
        data: { storeId, kategori, amount, tanggal: costDate, catatan: catatan || null },
      });
      await tx.financeEntry.create({
        data: {
          storeId,
          type: 'expense',
          amount,
          refType: 'operational_cost',
          refId: created.id,
          note: `Biaya ${kategori}${catatan ? `: ${catatan}` : ''}`,
          createdAt: costDate,
        },
      });
      return created;
    });

    res.status(201).json({ item });
  })
);

router.put(
  '/operational-costs/:id',
  validate(opCostSchema.partial()),
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const existing = await prisma.operationalCost.findFirst({ where: { id: req.params.id, storeId } });
    if (!existing) throw new AppError(404, 'Biaya operasional tidak ditemukan.');

    const data = {
      ...(req.body.kategori !== undefined ? { kategori: req.body.kategori } : {}),
      ...(req.body.amount !== undefined ? { amount: req.body.amount } : {}),
      ...(req.body.tanggal !== undefined ? { tanggal: new Date(req.body.tanggal) } : {}),
      ...(req.body.catatan !== undefined ? { catatan: req.body.catatan || null } : {}),
    };

    const item = await prisma.$transaction(async (tx) => {
      const updated = await tx.operationalCost.update({ where: { id: existing.id }, data });
      await tx.financeEntry.updateMany({
        where: { storeId, refType: 'operational_cost', refId: existing.id },
        data: {
          amount: updated.amount,
          note: `Biaya ${updated.kategori}${updated.catatan ? `: ${updated.catatan}` : ''}`,
          createdAt: updated.tanggal,
        },
      });
      return updated;
    });

    res.json({ item });
  })
);

router.delete(
  '/operational-costs/:id',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const existing = await prisma.operationalCost.findFirst({ where: { id: req.params.id, storeId } });
    if (!existing) throw new AppError(404, 'Biaya operasional tidak ditemukan.');

    await prisma.$transaction([
      prisma.financeEntry.deleteMany({ where: { storeId, refType: 'operational_cost', refId: existing.id } }),
      prisma.operationalCost.delete({ where: { id: existing.id } }),
    ]);

    res.json({ ok: true });
  })
);

export default router;
