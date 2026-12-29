import { prisma } from '../lib/prisma.js';
import { classifyBatchStatus, DEFAULT_MIN_STOCK, resolveMinStock } from './inventory.service.js';

export async function getAlertSettings(storeId) {
  const existing = await prisma.alertSetting.findUnique({ where: { storeId } });
  if (existing) return existing;
  return prisma.alertSetting.create({
    data: { storeId, lowStockThreshold: DEFAULT_MIN_STOCK, expiryDaysThreshold: 30, maxDiscountPercent: 100 },
  });
}

export async function computeStoreAlerts(storeId) {
  const settings = await getAlertSettings(storeId);
  const products = await prisma.product.findMany({
    where: { storeId, archivedAt: null },
    include: { batches: { where: { qty: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
  });

  const lowStock = [];
  const expiringSoon = [];
  const expired = [];

  for (const product of products) {
    const totalQty = product.batches.reduce((sum, b) => sum + b.qty, 0);
    const threshold = resolveMinStock(product, settings);
    if (totalQty <= threshold) {
      lowStock.push({
        type: 'low_stock',
        productId: product.id,
        productName: product.nama,
        satuan: product.satuan,
        qty: totalQty,
        minStock: threshold,
        message: `Stok ${product.nama} tinggal ${totalQty} ${product.satuan} (batas min ${threshold}).`,
      });
    }

    for (const batch of product.batches) {
      const { status, daysLeft } = classifyBatchStatus(batch.expiryDate, settings.expiryDaysThreshold);
      const batchLabel = batch.restockDate
        ? new Date(batch.restockDate).toISOString().slice(0, 10)
        : batch.kodeBatch;
      if (status === 'kedaluwarsa') {
        expired.push({
          type: 'expired',
          productId: product.id,
          batchId: batch.id,
          productName: product.nama,
          kodeBatch: batchLabel,
          qty: batch.qty,
          expiryDate: batch.expiryDate,
          daysLeft,
          message: `Batch ${batchLabel} (${product.nama}) sudah kedaluwarsa ${Math.abs(daysLeft)} hari lalu.`,
        });
      } else if (status === 'segera') {
        expiringSoon.push({
          type: 'expiring',
          productId: product.id,
          batchId: batch.id,
          productName: product.nama,
          kodeBatch: batchLabel,
          qty: batch.qty,
          expiryDate: batch.expiryDate,
          daysLeft,
          message: `Batch ${batchLabel} (${product.nama}) kedaluwarsa dalam ${daysLeft} hari.`,
        });
      }
    }
  }

  return { settings, lowStock, expiringSoon, expired };
}

export async function generateDailyNotificationsForStore(storeId) {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const alerts = await computeStoreAlerts(storeId);
  const candidates = [
    ...alerts.expired.map((a) => ({ type: 'expired', refId: a.batchId, message: a.message })),
    ...alerts.expiringSoon.map((a) => ({ type: 'expiring', refId: a.batchId, message: a.message })),
    ...alerts.lowStock.map((a) => ({ type: 'low_stock', refId: a.productId, message: a.message })),
  ];

  let generated = 0;
  const created = [];
  for (const item of candidates) {
    const exists = await prisma.notification.findFirst({
      where: { storeId, type: item.type, refId: item.refId, createdAt: { gte: startOfDay } },
    });
    if (!exists) {
      const row = await prisma.notification.create({
        data: { storeId, type: item.type, refId: item.refId, message: item.message },
      });
      created.push(row);
      generated += 1;
    }
  }
  return { generated, created, alerts };
}
