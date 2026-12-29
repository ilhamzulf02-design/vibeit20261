import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { computeProfitSummary } from '../services/inventory.service.js';

const router = Router();
router.use(authRequired);

router.get(
  '/monthly',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const year = Number.parseInt(req.query.year, 10) || new Date().getUTCFullYear();
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year + 1, 0, 1));

    const [sales, restocks, opCosts] = await Promise.all([
      prisma.sale.findMany({ where: { storeId, createdAt: { gte: start, lt: end } } }),
      prisma.restock.findMany({ where: { storeId, createdAt: { gte: start, lt: end } } }),
      prisma.operationalCost.findMany({ where: { storeId, tanggal: { gte: start, lt: end } } }),
    ]);

    const months = Array.from({ length: 12 }, (_, idx) => ({
      month: idx + 1,
      transactions: 0,
      revenue: 0,
      hpp: 0,
      restockExpense: 0,
      operationalCost: 0,
    }));

    for (const s of sales) {
      const m = months[new Date(s.createdAt).getUTCMonth()];
      m.transactions += 1;
      m.revenue += s.total;
      m.hpp += s.totalCost;
    }
    for (const r of restocks) {
      months[new Date(r.createdAt).getUTCMonth()].restockExpense += r.total;
    }
    for (const c of opCosts) {
      months[new Date(c.tanggal).getUTCMonth()].operationalCost += c.amount;
    }

    res.json({
      year,
      months: months.map((m) => ({
        month: m.month,
        transactions: m.transactions,
        ...computeProfitSummary(m),
      })),
    });
  })
);

router.get(
  '/daily',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const now = new Date();
    const year = Number.parseInt(req.query.year, 10) || now.getUTCFullYear();
    const month = Number.parseInt(req.query.month, 10) || now.getUTCMonth() + 1;
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

    const sales = await prisma.sale.findMany({
      where: { storeId, createdAt: { gte: start, lt: end } },
      select: { total: true, totalCost: true, createdAt: true },
    });

    const days = Array.from({ length: daysInMonth }, (_, i) => ({
      day: i + 1,
      date: `${year}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`,
      transactions: 0,
      revenue: 0,
      grossProfit: 0,
    }));

    for (const s of sales) {
      const d = days[new Date(s.createdAt).getUTCDate() - 1];
      d.transactions += 1;
      d.revenue += s.total;
      d.grossProfit += s.total - s.totalCost;
    }

    res.json({ year, month, days });
  })
);

router.get(
  '/top-products',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const now = new Date();
    const year = Number.parseInt(req.query.year, 10) || now.getUTCFullYear();
    const month = Number.parseInt(req.query.month, 10) || now.getUTCMonth() + 1;
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));

    const items = await prisma.saleItem.findMany({
      where: { sale: { storeId, createdAt: { gte: start, lt: end } } },
      include: { product: { select: { id: true, nama: true, kategori: true, satuan: true } } },
    });

    const map = new Map();
    for (const it of items) {
      const prev = map.get(it.productId) || {
        productId: it.productId,
        nama: it.product.nama,
        kategori: it.product.kategori,
        satuan: it.product.satuan,
        qty: 0,
        revenue: 0,
        profit: 0,
      };
      prev.qty += it.qty;
      prev.revenue += it.subtotal;
      prev.profit += it.subtotal - it.qty * it.cost;
      map.set(it.productId, prev);
    }

    const top = [...map.values()].sort((a, b) => b.qty - a.qty).slice(0, limit);
    res.json({ year, month, items: top });
  })
);

router.get(
  '/category',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const now = new Date();
    const year = Number.parseInt(req.query.year, 10) || now.getUTCFullYear();
    const month = Number.parseInt(req.query.month, 10) || now.getUTCMonth() + 1;
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));

    const items = await prisma.saleItem.findMany({
      where: { sale: { storeId, createdAt: { gte: start, lt: end } } },
      include: { product: { select: { kategori: true } } },
    });

    const map = new Map();
    for (const it of items) {
      const key = it.product.kategori || 'Umum';
      const prev = map.get(key) || { kategori: key, qty: 0, revenue: 0 };
      prev.qty += it.qty;
      prev.revenue += it.subtotal;
      map.set(key, prev);
    }

    res.json({ year, month, items: [...map.values()].sort((a, b) => b.revenue - a.revenue) });
  })
);

export default router;
