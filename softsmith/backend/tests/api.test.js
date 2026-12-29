import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';

const hasDb = Boolean(process.env.RUN_DB_TESTS === '1' && process.env.DATABASE_URL);

describe('health and auth guard', () => {
  it('returns 200 on /api/health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('rejects protected routes without token', async () => {
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(401);
  });

  it('rejects cron endpoint without valid secret', async () => {
    const res = await request(app).post('/api/cron/check-expiry');
    expect(res.status).toBe(401);
  });
});

describe.skipIf(!hasDb)('database integration (revision POS & inventory suite)', () => {
  const suffix = `${Date.now()}`;
  let tokenA = '';
  let tokenB = '';
  let storeAId = '';
  let storeBId = '';
  let productId = '';
  let product2Id = '';
  let expiredProductId = '';

  afterAll(async () => {
    for (const id of [storeAId, storeBId]) {
      if (!id) continue;
      await prisma.salePriceAudit.deleteMany({ where: { storeId: id } }).catch(() => {});
      await prisma.sale.deleteMany({ where: { storeId: id } }).catch(() => {});
      await prisma.restock.deleteMany({ where: { storeId: id } }).catch(() => {});
      await prisma.store.delete({ where: { id } }).catch(() => {});
    }
    await prisma.$disconnect();
  }, 30000);

  it('registers two isolated stores with default min stock 10', { timeout: 30000 }, async () => {
    const a = await request(app).post('/api/auth/register').send({
      namaUsaha: `Toko RevA ${suffix}`,
      email: `reva-${suffix}@test.local`,
      password: 'password123',
    });
    expect(a.status).toBe(201);
    tokenA = a.body.accessToken;
    storeAId = a.body.user.storeId;

    const settings = await request(app).get('/api/settings/alerts').set('Authorization', `Bearer ${tokenA}`);
    expect(settings.status).toBe(200);
    expect(settings.body.settings.lowStockThreshold).toBe(10);

    const b = await request(app).post('/api/auth/register').send({
      namaUsaha: `Toko RevB ${suffix}`,
      email: `revb-${suffix}@test.local`,
      password: 'password123',
    });
    expect(b.status).toBe(201);
    tokenB = b.body.accessToken;
    storeBId = b.body.user.storeId;
  });

  it('defaults satuan to PCS, generates unique barcode, and allows barcode reuse after archive', { timeout: 30000 }, async () => {
    const gen = await request(app)
      .post('/api/products/generate-barcode')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(gen.status).toBe(200);
    expect(gen.body.barcode).toMatch(/^20\d{10}$/);
    const sharedBarcode = gen.body.barcode;

    const p1 = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nama: 'Aqua Botol', hargaJual: 5000, barcode: sharedBarcode });
    expect(p1.status).toBe(201);
    expect(p1.body.product.satuan).toBe('PCS');
    expect(p1.body.product.effectiveMinStock).toBe(10);
    expect(p1.body.product.usesGlobalMinStock).toBe(true);

    // Duplicate on active product blocked
    const dup = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nama: 'Dup', hargaJual: 3000, barcode: sharedBarcode });
    expect(dup.status).toBe(409);

    // Archive p1 and reuse the exact same barcode on active p2
    const arch = await request(app)
      .delete(`/api/products/${p1.body.product.id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(arch.status).toBe(200);

    const p2 = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nama: 'Aqua Botol Baru', hargaJual: 6000, barcode: sharedBarcode });
    expect(p2.status).toBe(201);
    productId = p2.body.product.id;

    // Multi-tenant isolation
    const forbidden = await request(app)
      .get(`/api/products/${productId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(forbidden.status).toBe(404);
  });

  it('uses restockDate as batch code consistently across products on same date', { timeout: 30000 }, async () => {
    const p2 = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nama: 'Teh Gelas', hargaJual: 3000 });
    expect(p2.status).toBe(201);
    product2Id = p2.body.product.id;

    const restockDate = '2026-12-27';
    const r1 = await request(app)
      .post('/api/restock')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId, qty: 5, restockDate, expiryDate: '2028-01-01', hargaBeli: 4000 });
    expect(r1.status).toBe(201);
    expect(r1.body.batch.kodeBatch).toBe(restockDate);
    expect(r1.body.batch.restockDate).toBe(restockDate);

    const r2 = await request(app)
      .post('/api/restock')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId: product2Id, qty: 4, restockDate, expiryDate: '2027-06-01', hargaBeli: 1500 });
    expect(r2.status).toBe(201);
    expect(r2.body.batch.kodeBatch).toBe(restockDate);
  });

  it('blocks expired product sale, blocks oversell, detects stale price, supports discount & audit without altering master price', { timeout: 30000 }, async () => {
    const expProd = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nama: 'Roti Basi', hargaJual: 10000 });
    expiredProductId = expProd.body.product.id;
    await request(app)
      .post('/api/restock')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId: expiredProductId, qty: 3, restockDate: '2026-12-01', expiryDate: '2026-12-10', hargaBeli: 6000 });

    const expSale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ items: [{ productId: expiredProductId, qty: 1 }], paymentMethod: 'tunai', paidAmount: 20000 });
    expect(expSale.status).toBe(400);
    expect(expSale.body.error).toMatch(/kedaluwarsa/);

    // Oversell blocked
    const oversell = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ items: [{ productId, qty: 99 }], paymentMethod: 'tunai', paidAmount: 999999 });
    expect(oversell.status).toBe(400);

    // Stale price detected
    const stale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        items: [{ productId, qty: 1, expectedOriginalPrice: 1000 }],
        paymentMethod: 'tunai',
        paidAmount: 20000,
      });
    expect(stale.status).toBe(409);
    expect(stale.body.details.code).toBe('PRICE_CHANGED');

    // Valid sale with 10% discount on productId (6000 -> 5400, qty 2 = 10800)
    const sale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        items: [{ productId, qty: 2, expectedOriginalPrice: 6000, discountType: 'percent', discountValue: 10, reason: 'Pelanggan tetap' }],
        paymentMethod: 'tunai',
        paidAmount: 20000,
      });
    expect(sale.status).toBe(201);
    expect(sale.body.sale.subtotalBeforeDiscount).toBe(12000);
    expect(sale.body.sale.totalDiscount).toBe(1200);
    expect(sale.body.sale.total).toBe(10800);
    expect(sale.body.sale.change).toBe(9200);
    expect(sale.body.sale.items[0].originalPrice).toBe(6000);
    expect(sale.body.sale.items[0].price).toBe(5400);

    // Verify master product price was NOT changed
    const prodAfter = await request(app)
      .get(`/api/products/${productId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(prodAfter.body.product.hargaJual).toBe(6000);

    // Verify audit log recorded
    const audits = await prisma.salePriceAudit.findMany({ where: { storeId: storeAId } });
    expect(audits).toHaveLength(1);
    expect(audits[0].discountAmount).toBe(600);
  });

  it('exports valid xlsx and UTF-8 BOM csv reports', { timeout: 30000 }, async () => {
    const finXlsx = await request(app)
      .get('/api/reports/finance.xlsx')
      .set('Authorization', `Bearer ${tokenA}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(finXlsx.status).toBe(200);
    expect(finXlsx.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(finXlsx.body.subarray(0, 2).toString('ascii')).toBe('PK'); // ZIP header for valid .xlsx

    const stockXlsx = await request(app)
      .get('/api/reports/stock.xlsx')
      .set('Authorization', `Bearer ${tokenA}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(stockXlsx.status).toBe(200);
    expect(stockXlsx.body.subarray(0, 2).toString('ascii')).toBe('PK');

    const salesXlsx = await request(app)
      .get('/api/reports/sales.xlsx')
      .set('Authorization', `Bearer ${tokenA}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(salesXlsx.status).toBe(200);
    expect(salesXlsx.body.subarray(0, 2).toString('ascii')).toBe('PK');

    const stockCsv = await request(app)
      .get('/api/reports/stock.csv')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(stockCsv.status).toBe(200);
    expect(stockCsv.headers['content-type']).toContain('text/csv');
    expect(stockCsv.text).toContain('Stok Layak Jual');
    expect(stockCsv.text.startsWith('\uFEFF')).toBe(true);

    // Parse finance.xlsx and stock.xlsx back with ExcelJS to confirm structure & formats
    const ExcelJS = (await import('exceljs')).default;
    const finWb = new ExcelJS.Workbook();
    await finWb.xlsx.load(finXlsx.body);
    expect(finWb.worksheets.map((w) => w.name)).toEqual(['Laporan Keuangan', 'Ringkasan Laba']);
    expect(finWb.getWorksheet('Laporan Keuangan').getCell('A4').value).toBe('Tanggal');
    expect(finWb.getWorksheet('Laporan Keuangan').getCell('D5').numFmt).toContain('Rp');

    const stockWb = new ExcelJS.Workbook();
    await stockWb.xlsx.load(stockXlsx.body);
    const sw = stockWb.getWorksheet('Laporan Stok');
    expect(sw.getCell('A4').value).toBe('Produk');
    expect(sw.getCell('I4').value).toBe('Tanggal Restock');
    expect(sw.getCell('C5').numFmt).toBe('@');
  });

  it('prevents concurrent overselling and keeps batch stock non-negative', { timeout: 30000 }, async () => {
    const raceProd = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nama: 'Stok Terbatas, "Edisi" Uji', hargaJual: 5000 });
    expect(raceProd.status).toBe(201);
    const raceId = raceProd.body.product.id;

    await request(app)
      .post('/api/restock')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId: raceId, qty: 2, restockDate: '2026-12-28', expiryDate: '2028-01-01', hargaBeli: 2000 });

    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ items: [{ productId: raceId, qty: 2 }], paymentMethod: 'tunai', paidAmount: 10000 }),
      request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ items: [{ productId: raceId, qty: 2 }], paymentMethod: 'tunai', paidAmount: 10000 }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses[0]).toBe(201);
    expect([400, 409]).toContain(statuses[1]);

    const after = await request(app)
      .get(`/api/products/${raceId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(after.body.product.totalStock).toBe(0);
  });

  it('updates global min stock dynamically without overriding custom product min stock', { timeout: 30000 }, async () => {
    const customProd = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nama: 'Min Khusus', hargaJual: 4000, minStock: 3 });
    expect(customProd.body.product.effectiveMinStock).toBe(3);

    const upd = await request(app)
      .put('/api/settings/alerts')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ lowStockThreshold: 15, expiryDaysThreshold: 30, maxDiscountPercent: 20 });
    expect(upd.status).toBe(200);

    const [checkCustom, checkGlobal] = await Promise.all([
      request(app).get(`/api/products/${customProd.body.product.id}`).set('Authorization', `Bearer ${tokenA}`),
      request(app).get(`/api/products/${product2Id}`).set('Authorization', `Bearer ${tokenA}`),
    ]);
    expect(checkCustom.body.product.effectiveMinStock).toBe(3);
    expect(checkGlobal.body.product.effectiveMinStock).toBe(15);
    expect(checkGlobal.body.product.stockStatus).toBe('menipis');

    // Enforce maxDiscountPercent (20%) on server side
    const overDisc = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        items: [{ productId: product2Id, qty: 1, discountType: 'percent', discountValue: 50 }],
        paymentMethod: 'tunai',
        paidAmount: 10000,
      });
    expect(overDisc.status).toBe(400);
    expect(overDisc.body.error).toMatch(/maksimum/);
  });

  it('handles special CSV characters cleanly without shifting columns', { timeout: 30000 }, async () => {
    const csvRes = await request(app)
      .get('/api/reports/stock.csv')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('"Stok Terbatas, ""Edisi"" Uji"');
  });
});
