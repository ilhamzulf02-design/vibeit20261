import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { allocateFefoBatches, computeUnitPricing } from '../services/inventory.service.js';
import { getAlertSettings } from '../services/alert.service.js';

const router = Router();
router.use(authRequired);

const ALLOWED_SALE_ROLES = new Set(['owner', 'admin', 'kasir']);

const saleItemSchema = z.object({
  productId: z.string().min(1),
  qty: z.coerce.number().int().positive('Jumlah harus lebih dari 0'),
  expectedOriginalPrice: z.coerce.number().int().min(0).optional().nullable(),
  customPrice: z.coerce.number().int().min(0).optional().nullable(),
  discountType: z.enum(['percent', 'nominal']).optional().nullable(),
  discountValue: z.coerce.number().min(0).optional().nullable(),
  reason: z.string().trim().max(180).optional().nullable(),
});

const saleSchema = z.object({
  items: z.array(saleItemSchema).min(1, 'Keranjang tidak boleh kosong'),
  paymentMethod: z.enum(['tunai', 'qris', 'transfer']).default('tunai'),
  paidAmount: z.coerce.number().int().min(0, 'Jumlah bayar tidak boleh negatif'),
  confirmPriceChanges: z.boolean().optional().default(false),
});

router.post(
  '/',
  validate(saleSchema),
  asyncHandler(async (req, res) => {
    if (!ALLOWED_SALE_ROLES.has(req.user.role)) {
      throw new AppError(403, 'Anda tidak memiliki izin untuk memproses transaksi penjualan.');
    }

    const storeId = req.user.storeId;
    const userId = req.user.id;
    const { items, paymentMethod, paidAmount, confirmPriceChanges } = req.body;
    const settings = await getAlertSettings(storeId);
    const maxDiscountPercent = settings.maxDiscountPercent ?? 100;

    // Group duplicate productId entries while keeping any explicit override metadata
    const grouped = new Map();
    for (const item of items) {
      const prev = grouped.get(item.productId);
      if (prev) {
        prev.qty += item.qty;
        if (item.customPrice !== undefined && item.customPrice !== null) prev.customPrice = item.customPrice;
        if (item.discountType) {
          prev.discountType = item.discountType;
          prev.discountValue = item.discountValue;
        }
        if (item.reason) prev.reason = item.reason;
      } else {
        grouped.set(item.productId, { ...item });
      }
    }

    const receipt = await prisma.$transaction(async (tx) => {
      let subtotalBeforeDiscount = 0;
      let totalDiscount = 0;
      let total = 0;
      let totalCost = 0;
      const saleItemsData = [];
      const stockUpdates = [];
      const auditEntries = [];
      const priceChanges = [];

      for (const [productId, reqItem] of grouped.entries()) {
        const product = await tx.product.findFirst({
          where: { id: productId, storeId, archivedAt: null },
          include: { batches: { where: { qty: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
        });
        if (!product) throw new AppError(404, 'Salah satu produk tidak ditemukan atau sudah diarsipkan.');

        // Detect stale client price before proceeding
        if (
          reqItem.expectedOriginalPrice !== null &&
          reqItem.expectedOriginalPrice !== undefined &&
          reqItem.expectedOriginalPrice !== product.hargaJual
        ) {
          priceChanges.push({
            productId: product.id,
            nama: product.nama,
            oldPrice: reqItem.expectedOriginalPrice,
            newPrice: product.hargaJual,
          });
        }

        // Strict FEFO allocation excluding expired batches
        const allocations = allocateFefoBatches(product.batches, reqItem.qty, { excludeExpired: true });

        // Authoritative server-side pricing & discount calculation
        const pricing = computeUnitPricing({
          originalPrice: product.hargaJual,
          customPrice: reqItem.customPrice,
          discountType: reqItem.discountType,
          discountValue: reqItem.discountValue,
          maxDiscountPercent,
        });

        for (const { batch, take } of allocations) {
          const lineOriginal = take * pricing.originalPrice;
          const lineDiscount = take * pricing.discountAmount;
          const lineSubtotal = take * pricing.finalPrice;
          subtotalBeforeDiscount += lineOriginal;
          totalDiscount += lineDiscount;
          total += lineSubtotal;
          totalCost += take * batch.hargaBeli;
          saleItemsData.push({
            productId: product.id,
            batchId: batch.id,
            qty: take,
            originalPrice: pricing.originalPrice,
            discountType: pricing.discountType,
            discountValue: pricing.discountValue,
            discountAmount: pricing.discountAmount,
            priceOverrideReason: reqItem.reason || null,
            price: pricing.finalPrice,
            cost: batch.hargaBeli,
            subtotal: lineSubtotal,
          });
          stockUpdates.push({ batchId: batch.id, productId: product.id, take });
        }

        if (pricing.isOverridden) {
          auditEntries.push({
            storeId,
            productId: product.id,
            userId,
            originalPrice: pricing.originalPrice,
            finalPrice: pricing.finalPrice,
            discountType: pricing.discountType,
            discountValue: pricing.discountValue,
            discountAmount: pricing.discountAmount,
            reason: reqItem.reason || null,
          });
        }
      }

      if (priceChanges.length > 0 && !confirmPriceChanges) {
        throw new AppError(409, 'Harga beberapa produk telah diperbarui di database. Periksa ulang total pembayaran.', {
          code: 'PRICE_CHANGED',
          priceChanges,
        });
      }

      if (paidAmount < total) {
        throw new AppError(400, `Pembayaran kurang. Total ${total}, dibayar ${paidAmount}.`);
      }

      const change = paidAmount - total;
      const sale = await tx.sale.create({
        data: {
          storeId,
          subtotalBeforeDiscount,
          totalDiscount,
          total,
          totalCost,
          paymentMethod,
          paidAmount,
          change,
          items: { create: saleItemsData },
        },
        include: {
          items: {
            include: {
              product: { select: { id: true, nama: true, satuan: true, barcode: true } },
              batch: { select: { id: true, kodeBatch: true, restockDate: true, expiryDate: true } },
            },
          },
        },
      });

      if (auditEntries.length > 0) {
        await tx.salePriceAudit.createMany({
          data: auditEntries.map((a) => ({ ...a, saleId: sale.id })),
        });
      }

      for (const u of stockUpdates) {
        // Atomic conditional decrement guards against concurrent overselling
        const updated = await tx.batch.updateMany({
          where: { id: u.batchId, qty: { gte: u.take } },
          data: { qty: { decrement: u.take } },
        });
        if (updated.count === 0) {
          throw new AppError(409, 'Stok batch berubah saat transaksi berlangsung. Silakan coba lagi.');
        }
        await tx.stockMovement.create({
          data: {
            productId: u.productId,
            batchId: u.batchId,
            tipe: 'out',
            qty: u.take,
            refType: 'sale',
            refId: sale.id,
          },
        });
      }

      await tx.financeEntry.create({
        data: {
          storeId,
          type: 'income',
          amount: total,
          refType: 'sale',
          refId: sale.id,
          note: `Penjualan ${paymentMethod.toUpperCase()} (${sale.items.length} item batch)${totalDiscount > 0 ? ` [diskon Rp ${totalDiscount}]` : ''}`,
        },
      });

      return sale;
    });

    res.status(201).json({ sale: receipt });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const from = req.query.from ? new Date(String(req.query.from)) : null;
    const to = req.query.to ? new Date(String(req.query.to)) : null;
    if (to) to.setUTCHours(23, 59, 59, 999);
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));

    const where = { storeId };
    if (from || to) {
      where.createdAt = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
    }

    const [total, items] = await Promise.all([
      prisma.sale.count({ where }),
      prisma.sale.findMany({
        where,
        include: {
          items: {
            include: {
              product: { select: { id: true, nama: true, satuan: true } },
              batch: { select: { id: true, kodeBatch: true, restockDate: true, expiryDate: true } },
            },
          },
        },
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
  '/:id',
  asyncHandler(async (req, res) => {
    const sale = await prisma.sale.findFirst({
      where: { id: req.params.id, storeId: req.user.storeId },
      include: {
        items: {
          include: {
            product: { select: { id: true, nama: true, satuan: true, barcode: true } },
            batch: { select: { id: true, kodeBatch: true, restockDate: true, expiryDate: true } },
          },
        },
      },
    });
    if (!sale) throw new AppError(404, 'Transaksi penjualan tidak ditemukan.');
    res.json({ sale });
  })
);

export default router;
