import { AppError } from '../lib/errors.js';

export const DEFAULT_MIN_STOCK = 10;

export function resolveMinStock(product, settings) {
  if (product && product.minStock !== null && product.minStock !== undefined) {
    return Number(product.minStock);
  }
  if (settings && settings.lowStockThreshold !== null && settings.lowStockThreshold !== undefined) {
    return Number(settings.lowStockThreshold);
  }
  return DEFAULT_MIN_STOCK;
}

export function formatDateStr(date = new Date()) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

export function isBatchExpired(expiryDate, now = new Date()) {
  if (!expiryDate) return false;
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const exp = new Date(expiryDate);
  exp.setUTCHours(0, 0, 0, 0);
  return exp.getTime() < today.getTime();
}

/**
 * Pure FEFO batch allocator: picks earliest non-expired expiryDate first (null expiry last),
 * breaking ties by createdAt ascending.
 */
export function allocateFefoBatches(batches, requestedQty, { excludeExpired = true, now = new Date() } = {}) {
  if (!Number.isInteger(requestedQty) || requestedQty <= 0) {
    throw new AppError(400, 'Jumlah barang harus bilangan bulat positif.');
  }

  const positiveBatches = [...batches].filter((b) => b.qty > 0);
  const eligible = excludeExpired
    ? positiveBatches.filter((b) => !isBatchExpired(b.expiryDate, now))
    : positiveBatches;

  if (excludeExpired && eligible.length === 0 && positiveBatches.length > 0) {
    throw new AppError(400, 'Produk sudah kedaluwarsa dan tidak dapat dijual.');
  }

  const sorted = eligible.sort((a, b) => {
    const ta = a.expiryDate ? new Date(a.expiryDate).getTime() : Number.POSITIVE_INFINITY;
    const tb = b.expiryDate ? new Date(b.expiryDate).getTime() : Number.POSITIVE_INFINITY;
    if (ta !== tb) return ta - tb;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });

  let remaining = requestedQty;
  const allocations = [];
  for (const batch of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(batch.qty, remaining);
    allocations.push({ batch, take });
    remaining -= take;
  }

  if (remaining > 0) {
    const available = requestedQty - remaining;
    throw new AppError(400, `Stok layak jual tidak mencukupi. Tersedia ${available}, diminta ${requestedQty}.`);
  }

  return allocations;
}

/**
 * Single authoritative price/discount calculation per unit.
 * Never produces a negative price.
 */
export function computeUnitPricing({
  originalPrice,
  customPrice = null,
  discountType = null,
  discountValue = null,
  maxDiscountPercent = 100,
}) {
  const base = Math.max(0, Math.round(Number(originalPrice) || 0));
  const maxPct = Math.min(100, Math.max(0, Number(maxDiscountPercent ?? 100)));

  let finalPrice = base;
  let normType = null;
  let normValue = null;
  let discountAmount = 0;

  if (discountType === 'percent') {
    const pct = Number(discountValue);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new AppError(400, 'Diskon persentase harus antara 0% sampai 100%.');
    }
    if (pct > maxPct) {
      throw new AppError(400, `Diskon melebihi batas maksimum toko (${maxPct}%).`);
    }
    discountAmount = Math.round((base * pct) / 100);
    finalPrice = Math.max(0, base - discountAmount);
    normType = pct > 0 ? 'percent' : null;
    normValue = pct > 0 ? Math.round(pct) : null;
  } else if (discountType === 'nominal') {
    const nom = Math.round(Number(discountValue));
    if (!Number.isFinite(nom) || nom < 0) {
      throw new AppError(400, 'Diskon nominal tidak boleh negatif.');
    }
    if (nom > base) {
      throw new AppError(400, 'Diskon nominal tidak boleh melebihi harga asli produk.');
    }
    if (base > 0 && (nom / base) * 100 > maxPct) {
      throw new AppError(400, `Diskon nominal melebihi batas maksimum toko (${maxPct}%).`);
    }
    discountAmount = nom;
    finalPrice = Math.max(0, base - discountAmount);
    normType = nom > 0 ? 'nominal' : null;
    normValue = nom > 0 ? nom : null;
  } else if (customPrice !== null && customPrice !== undefined) {
    const cp = Math.round(Number(customPrice));
    if (!Number.isFinite(cp) || cp < 0) {
      throw new AppError(400, 'Harga jual tidak boleh negatif.');
    }
    finalPrice = cp;
    if (cp < base) {
      discountAmount = base - cp;
      const pct = base > 0 ? (discountAmount / base) * 100 : 0;
      if (pct > maxPct) {
        throw new AppError(400, `Potongan harga melebihi batas maksimum toko (${maxPct}%).`);
      }
      normType = 'nominal';
      normValue = discountAmount;
    } else if (cp > base) {
      normType = 'override';
      normValue = cp;
      discountAmount = 0;
    }
  }

  return {
    originalPrice: base,
    finalPrice,
    discountType: normType,
    discountValue: normValue,
    discountAmount,
    isOverridden: finalPrice !== base,
  };
}

/**
 * Pure profit summary helper used by finance & statistics endpoints.
 * Laba kotor = revenue - HPP; Laba bersih = laba kotor - biaya operasional.
 */
export function computeProfitSummary({ revenue = 0, hpp = 0, operationalCost = 0, restockExpense = 0 }) {
  const grossProfit = revenue - hpp;
  const netProfit = grossProfit - operationalCost;
  const totalExpense = restockExpense + operationalCost;
  return {
    totalIncome: revenue,
    totalExpense,
    restockExpense,
    operationalCost,
    hpp,
    grossProfit,
    netProfit,
  };
}

export function classifyBatchStatus(expiryDate, expiryDaysThreshold = 30, now = new Date()) {
  if (!expiryDate) return { status: 'aman', daysLeft: null };
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const exp = new Date(expiryDate);
  exp.setUTCHours(0, 0, 0, 0);
  const daysLeft = Math.floor((exp.getTime() - today.getTime()) / 86400000);
  if (daysLeft < 0) return { status: 'kedaluwarsa', daysLeft };
  if (daysLeft <= expiryDaysThreshold) return { status: 'segera', daysLeft };
  return { status: 'aman', daysLeft };
}

export function classifyStockStatus(totalQty, minStock = DEFAULT_MIN_STOCK) {
  if (totalQty <= 0) return 'habis';
  if (totalQty <= minStock) return 'menipis';
  return 'aman';
}
