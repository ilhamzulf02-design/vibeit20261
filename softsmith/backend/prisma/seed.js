import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

function daysFromNow(days) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

async function main() {
  const existing = await prisma.user.findUnique({ where: { email: 'demo@softsmith.id' } });
  if (existing) {
    console.log('Seed skipped: demo@softsmith.id already exists.');
    return;
  }

  const store = await prisma.store.create({
    data: {
      namaUsaha: 'Toko Berkah Mandiri',
      alamat: 'Jl. Merdeka No. 12, Bandung',
      telepon: '081234567890',
      alertSetting: {
        create: { lowStockThreshold: 10, expiryDaysThreshold: 30, maxDiscountPercent: 100 },
      },
    },
  });

  const passwordHash = await bcrypt.hash('demo1234', 10);
  const user = await prisma.user.create({
    data: {
      nama: 'Rina Sari',
      email: 'demo@softsmith.id',
      passwordHash,
      storeId: store.id,
      role: 'owner',
    },
  });

  const productDefs = [
    { nama: 'Indomie Goreng Original', kategori: 'Makanan Instan', satuan: 'pcs', barcode: '8998866200317', hargaJual: 3500, minStock: 10, batches: [{ kodeBatch: 'IND-01', qty: 24, expiryDate: daysFromNow(18), hargaBeli: 2800 }, { kodeBatch: 'IND-02', qty: 30, expiryDate: daysFromNow(150), hargaBeli: 2850 }] },
    { nama: 'Ultra Milk Full Cream 1L', kategori: 'Minuman', satuan: 'kotak', barcode: '8998009010109', hargaJual: 19500, minStock: 6, batches: [{ kodeBatch: 'ULT-A', qty: 5, expiryDate: daysFromNow(7), hargaBeli: 16000 }, { kodeBatch: 'ULT-B', qty: 8, expiryDate: daysFromNow(90), hargaBeli: 16200 }] },
    { nama: 'Teh Botol Sosro 450ml', kategori: 'Minuman', satuan: 'botol', barcode: '8992761136017', hargaJual: 6000, minStock: 8, batches: [{ kodeBatch: 'TBS-09', qty: 4, expiryDate: daysFromNow(120), hargaBeli: 4200 }] },
    { nama: 'Beras Pandan Wangi 5kg', kategori: 'Sembako', satuan: 'karung', barcode: '8991234500012', hargaJual: 78000, minStock: 5, batches: [{ kodeBatch: 'BRS-12', qty: 12, expiryDate: daysFromNow(240), hargaBeli: 67000 }] },
    { nama: 'Minyak Goreng Bimoli 1L', kategori: 'Sembako', satuan: 'pouch', barcode: '8992628010016', hargaJual: 19000, minStock: 6, batches: [{ kodeBatch: 'BML-03', qty: 15, expiryDate: daysFromNow(180), hargaBeli: 15800 }] },
    { nama: 'Roti Tawar Sari Roti', kategori: 'Roti', satuan: 'bungkus', barcode: '8992753101012', hargaJual: 16000, minStock: 4, batches: [{ kodeBatch: 'SRT-OLD', qty: 2, expiryDate: daysFromNow(-2), hargaBeli: 12500 }, { kodeBatch: 'SRT-NEW', qty: 6, expiryDate: daysFromNow(5), hargaBeli: 12500 }] },
    { nama: 'Kopi Kapal Api Mix 10s', kategori: 'Minuman', satuan: 'renteng', barcode: '8991002101015', hargaJual: 15000, minStock: 5, batches: [{ kodeBatch: 'KPA-01', qty: 18, expiryDate: daysFromNow(200), hargaBeli: 11800 }] },
    { nama: 'Gula Pasir Gulaku 1kg', kategori: 'Sembako', satuan: 'pack', barcode: '8993053131014', hargaJual: 18500, minStock: 8, batches: [{ kodeBatch: 'GLK-04', qty: 3, expiryDate: daysFromNow(365), hargaBeli: 15500 }] },
  ];

  const createdProducts = [];
  for (const def of productDefs) {
    const product = await prisma.product.create({
      data: {
        storeId: store.id,
        nama: def.nama,
        kategori: def.kategori,
        satuan: def.satuan,
        barcode: def.barcode,
        hargaJual: def.hargaJual,
        minStock: def.minStock,
      },
    });
    const batches = [];
    for (const b of def.batches) {
      const batch = await prisma.batch.create({
        data: {
          productId: product.id,
          kodeBatch: b.kodeBatch,
          qty: b.qty,
          expiryDate: b.expiryDate,
          hargaBeli: b.hargaBeli,
        },
      });
      await prisma.stockMovement.create({
        data: {
          productId: product.id,
          batchId: batch.id,
          tipe: 'in',
          qty: b.qty,
          refType: 'restock',
          refId: batch.id,
        },
      });
      const restock = await prisma.restock.create({
        data: {
          storeId: store.id,
          productId: product.id,
          batchId: batch.id,
          qty: b.qty,
          hargaBeli: b.hargaBeli,
          total: b.qty * b.hargaBeli,
          createdAt: daysFromNow(-10),
        },
      });
      await prisma.financeEntry.create({
        data: {
          storeId: store.id,
          type: 'expense',
          amount: restock.total,
          refType: 'restock',
          refId: restock.id,
          note: `Restock ${product.nama} (${b.kodeBatch})`,
          createdAt: daysFromNow(-10),
        },
      });
      batches.push(batch);
    }
    createdProducts.push({ product, batches });
  }

  // Create sample sales over the last 6 days for charts & top products
  const sampleSales = [
    { daysAgo: 5, items: [{ idx: 0, qty: 6 }, { idx: 2, qty: 4 }], method: 'tunai' },
    { daysAgo: 4, items: [{ idx: 3, qty: 2 }, { idx: 4, qty: 3 }], method: 'qris' },
    { daysAgo: 3, items: [{ idx: 1, qty: 3 }, { idx: 6, qty: 2 }], method: 'tunai' },
    { daysAgo: 2, items: [{ idx: 0, qty: 8 }, { idx: 7, qty: 2 }], method: 'transfer' },
    { daysAgo: 1, items: [{ idx: 4, qty: 2 }, { idx: 5, qty: 2 }], method: 'qris' },
    { daysAgo: 0, items: [{ idx: 0, qty: 4 }, { idx: 1, qty: 2 }, { idx: 2, qty: 2 }], method: 'tunai' },
  ];

  for (const s of sampleSales) {
    const createdAt = daysFromNow(-s.daysAgo);
    let total = 0;
    let totalCost = 0;
    const itemRows = s.items.map(({ idx, qty }) => {
      const { product, batches } = createdProducts[idx];
      const batch = batches[0];
      const subtotal = qty * product.hargaJual;
      total += subtotal;
      totalCost += qty * batch.hargaBeli;
      return {
        productId: product.id,
        batchId: batch.id,
        qty,
        price: product.hargaJual,
        cost: batch.hargaBeli,
        subtotal,
      };
    });
    const sale = await prisma.sale.create({
      data: {
        storeId: store.id,
        total,
        totalCost,
        paymentMethod: s.method,
        paidAmount: total,
        change: 0,
        createdAt,
        items: { create: itemRows },
      },
    });
    await prisma.financeEntry.create({
      data: {
        storeId: store.id,
        type: 'income',
        amount: total,
        refType: 'sale',
        refId: sale.id,
        note: `Penjualan ${s.method.toUpperCase()}`,
        createdAt,
      },
    });
  }

  await prisma.operationalCost.createMany({
    data: [
      { storeId: store.id, kategori: 'Listrik', amount: 175000, tanggal: daysFromNow(-4), catatan: 'Token listrik toko' },
      { storeId: store.id, kategori: 'Internet', amount: 150000, tanggal: daysFromNow(-2), catatan: 'Paket Wi-Fi kasir' },
    ],
  });

  await prisma.feedback.create({
    data: {
      userId: user.id,
      storeId: store.id,
      name: user.nama,
      email: user.email,
      type: 'Fitur',
      message: 'Export laporan bulanan dalam format CSV sangat membantu pembukuan toko.',
      status: 'Dibaca',
    },
  });

  console.log('Seed complete! Demo login: demo@softsmith.id / demo1234');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
