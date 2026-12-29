import { describe, expect, it } from 'vitest';
import {
  allocateFefoBatches,
  classifyBatchStatus,
  classifyStockStatus,
  computeProfitSummary,
  computeUnitPricing,
  DEFAULT_MIN_STOCK,
  resolveMinStock,
} from '../src/services/inventory.service.js';
import { toCsv } from '../src/lib/csv.js';
import { sanitizeUserMessage } from '../src/services/ai.service.js';

describe('allocateFefoBatches', () => {
  const now = new Date('2026-12-27T00:00:00Z');

  it('picks earliest non-expired expiry first and splits across batches', () => {
    const batches = [
      { id: 'late', qty: 10, expiryDate: '2027-06-01', createdAt: '2026-01-01' },
      { id: 'soon', qty: 3, expiryDate: '2026-12-30', createdAt: '2026-02-01' },
      { id: 'none', qty: 5, expiryDate: null, createdAt: '2026-01-01' },
    ];
    const result = allocateFefoBatches(batches, 5, { excludeExpired: true, now });
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ take: 3, batch: { id: 'soon' } });
    expect(result[1]).toMatchObject({ take: 2, batch: { id: 'late' } });
  });

  it('rejects selling expired-only batches', () => {
    const batches = [
      { id: 'exp', qty: 5, expiryDate: '2026-12-20', createdAt: '2026-01-01' },
    ];
    expect(() => allocateFefoBatches(batches, 1, { excludeExpired: true, now })).toThrow(/kedaluwarsa/);
  });

  it('ignores expired batches when fresh stock exists', () => {
    const batches = [
      { id: 'exp', qty: 10, expiryDate: '2026-12-20', createdAt: '2026-01-01' },
      { id: 'fresh', qty: 3, expiryDate: '2027-03-01', createdAt: '2026-02-01' },
    ];
    const result = allocateFefoBatches(batches, 3, { excludeExpired: true, now });
    expect(result).toHaveLength(1);
    expect(result[0].batch.id).toBe('fresh');
    expect(() => allocateFefoBatches(batches, 4, { excludeExpired: true, now })).toThrow(/Stok layak jual tidak mencukupi/);
  });

  it('throws when total stock is insufficient', () => {
    const batches = [{ id: 'b1', qty: 2, expiryDate: '2027-01-01', createdAt: '2026-01-01' }];
    expect(() => allocateFefoBatches(batches, 5, { excludeExpired: true, now })).toThrow(/Stok layak jual tidak mencukupi/);
  });
});

describe('computeUnitPricing', () => {
  it('computes percentage discount accurately', () => {
    const res = computeUnitPricing({ originalPrice: 20000, discountType: 'percent', discountValue: 15 });
    expect(res.discountAmount).toBe(3000);
    expect(res.finalPrice).toBe(17000);
    expect(res.isOverridden).toBe(true);
  });

  it('computes nominal discount and blocks > originalPrice', () => {
    const res = computeUnitPricing({ originalPrice: 15000, discountType: 'nominal', discountValue: 5000 });
    expect(res.finalPrice).toBe(10000);
    expect(() => computeUnitPricing({ originalPrice: 15000, discountType: 'nominal', discountValue: 16000 })).toThrow(/melebihi/);
  });

  it('supports manual custom price override and enforces maxDiscountPercent', () => {
    const ok = computeUnitPricing({ originalPrice: 10000, customPrice: 8000, maxDiscountPercent: 25 });
    expect(ok.finalPrice).toBe(8000);
    expect(ok.discountAmount).toBe(2000);
    expect(() => computeUnitPricing({ originalPrice: 10000, customPrice: 5000, maxDiscountPercent: 25 })).toThrow(/batas maksimum/);
  });
});

describe('min stock resolution & defaults', () => {
  it('uses default 10, respects global setting, and honors custom product minStock', () => {
    expect(DEFAULT_MIN_STOCK).toBe(10);
    expect(resolveMinStock({ minStock: null }, { lowStockThreshold: 10 })).toBe(10);
    expect(resolveMinStock({ minStock: null }, { lowStockThreshold: 15 })).toBe(15);
    expect(resolveMinStock({ minStock: 4 }, { lowStockThreshold: 15 })).toBe(4);
    expect(classifyStockStatus(10, 10)).toBe('menipis');
    expect(classifyStockStatus(11, 10)).toBe('aman');
    expect(classifyStockStatus(0, 10)).toBe('habis');
  });
});

describe('computeProfitSummary', () => {
  it('computes gross profit and net profit consistently', () => {
    const summary = computeProfitSummary({
      revenue: 500000,
      hpp: 320000,
      operationalCost: 80000,
      restockExpense: 200000,
    });
    expect(summary.grossProfit).toBe(180000);
    expect(summary.netProfit).toBe(100000);
    expect(summary.totalExpense).toBe(280000);
  });
});

describe('status classifiers', () => {
  it('classifies batch expiry status', () => {
    const now = new Date('2026-12-25T00:00:00Z');
    expect(classifyBatchStatus('2026-12-20', 30, now).status).toBe('kedaluwarsa');
    expect(classifyBatchStatus('2027-01-05', 30, now).status).toBe('segera');
    expect(classifyBatchStatus('2027-06-01', 30, now).status).toBe('aman');
    expect(classifyBatchStatus(null, 30, now).status).toBe('aman');
  });
});

describe('security helpers', () => {
  it('neutralizes CSV formula injection, adds UTF-8 BOM, and keeps numbers numeric', () => {
    const csv = toCsv(['Nama', 'Nominal', 'Catatan'], [['=SUM(A1)', 15000, 'A "B"']]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain(`"'=SUM(A1)"`);
    expect(csv).toContain(',15000,');
    expect(csv).toContain('"A ""B"""');
  });

  it('sanitizes control characters and trims AI message length', () => {
    expect(sanitizeUserMessage('  Halo\u0000 dunia  ')).toBe('Halo dunia');
    expect(sanitizeUserMessage('a'.repeat(1500)).length).toBe(1000);
  });
});
