import { Router } from 'express';
import ExcelJS from 'exceljs';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { formatDateOnly, toCsv } from '../lib/csv.js';
import {
  classifyBatchStatus,
  classifyStockStatus,
  computeProfitSummary,
  isBatchExpired,
  resolveMinStock,
} from '../services/inventory.service.js';
import { getAlertSettings } from '../services/alert.service.js';

const router = Router();
router.use(authRequired);

const IDR_FMT = '"Rp"#,##0;-"Rp"#,##0;"Rp"0';
const DATE_FMT = 'dd/mm/yyyy';

function parseDateRange(fromStr, toStr) {
  const from = fromStr ? new Date(`${String(fromStr).slice(0, 10)}T00:00:00.000Z`) : null;
  const to = toStr ? new Date(`${String(toStr).slice(0, 10)}T23:59:59.999Z`) : null;
  const label = fromStr || toStr ? `${fromStr || 'Awal'} s.d. ${toStr || 'Sekarang'}` : 'Semua Periode';
  return { from, to, label };
}

function sendCsv(res, filename, content) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(content);
}

async function sendXlsx(res, filename, workbook) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  await workbook.xlsx.write(res);
  res.end();
}

function styleWorkbookSheet(ws, { title, subtitle, headers, colWidths }) {
  const colCount = headers.length;
  ws.mergeCells(1, 1, 1, colCount);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { size: 14, bold: true, color: { argb: 'FF2A2118' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 24;

  ws.mergeCells(2, 1, 2, colCount);
  const subCell = ws.getCell(2, 1);
  subCell.value = subtitle;
  subCell.font = { size: 10, italic: true, color: { argb: 'FF6B6258' } };
  ws.getRow(2).height = 18;

  ws.addRow([]); // spacer row 3
  const headerRow = ws.addRow(headers);
  headerRow.height = 22;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0784A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD5C7B2' } },
      left: { style: 'thin', color: { argb: 'FFD5C7B2' } },
      bottom: { style: 'thin', color: { argb: 'FFD5C7B2' } },
      right: { style: 'thin', color: { argb: 'FFD5C7B2' } },
    };
  });

  ws.columns = colWidths.map((w) => ({ width: w }));
  ws.views = [{ state: 'frozen', ySplit: 4 }];
}

function borderDataRow(row) {
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFEFE6D8' } },
      left: { style: 'thin', color: { argb: 'FFEFE6D8' } },
      bottom: { style: 'thin', color: { argb: 'FFEFE6D8' } },
      right: { style: 'thin', color: { argb: 'FFEFE6D8' } },
    };
  });
}

function statusLabel(status) {
  const map = { aman: 'Aman', menipis: 'Menipis', habis: 'Habis', segera: 'Segera Kedaluwarsa', kedaluwarsa: 'Kedaluwarsa' };
  return map[status] || status;
}

async function getStoreName(storeId) {
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { namaUsaha: true } });
  return store?.namaUsaha || 'SoftSmith';
}

/* ================== CSV EXPORTS ================== */

router.get(
  '/sales.csv',
  asyncHandler(async (req, res) => {
    const { from, to } = parseDateRange(req.query.from, req.query.to);
    const sales = await prisma.sale.findMany({
      where: {
        storeId: req.user.storeId,
        ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
    });

    const rows = sales.map((s) => [
      s.id,
      formatDateOnly(s.createdAt),
      s.paymentMethod.toUpperCase(),
      s.items.reduce((sum, i) => sum + i.qty, 0),
      s.subtotalBeforeDiscount ?? s.total,
      s.totalDiscount ?? 0,
      s.total,
      s.totalCost,
      s.total - s.totalCost,
      s.paidAmount,
      s.change,
    ]);
    sendCsv(
      res,
      'laporan-penjualan.csv',
      toCsv(
        ['ID Transaksi', 'Tanggal', 'Metode Bayar', 'Qty Item', 'Subtotal Sebelum Diskon', 'Total Diskon', 'Total Akhir', 'HPP', 'Laba Kotor', 'Dibayar', 'Kembalian'],
        rows
      )
    );
  })
);

router.get(
  '/finance.csv',
  asyncHandler(async (req, res) => {
    const { from, to } = parseDateRange(req.query.from, req.query.to);
    const entries = await prisma.financeEntry.findMany({
      where: {
        storeId: req.user.storeId,
        ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    const rows = entries.map((e) => [
      formatDateOnly(e.createdAt),
      e.type === 'income' ? 'Pemasukan' : 'Pengeluaran',
      e.refType === 'sale' ? 'Penjualan' : e.refType === 'restock' ? 'Restock' : 'Biaya Operasional',
      e.amount,
      e.note || '',
    ]);
    sendCsv(res, 'laporan-keuangan.csv', toCsv(['Tanggal', 'Tipe', 'Sumber', 'Nominal (Rp)', 'Catatan'], rows));
  })
);

router.get(
  '/stock.csv',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const [settings, products] = await Promise.all([
      getAlertSettings(storeId),
      prisma.product.findMany({
        where: { storeId, archivedAt: null },
        include: { batches: { where: { qty: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
        orderBy: { nama: 'asc' },
      }),
    ]);

    const rows = [];
    for (const p of products) {
      const minStock = resolveMinStock(p, settings);
      const totalStock = p.batches.reduce((s, b) => s + b.qty, 0);
      const sellable = p.batches.filter((b) => !isBatchExpired(b.expiryDate)).reduce((s, b) => s + b.qty, 0);
      const stockStat = statusLabel(classifyStockStatus(totalStock, minStock));
      if (!p.batches.length) {
        rows.push([p.nama, p.kategori, p.barcode || '', p.satuan, minStock, 0, 0, stockStat, '', 0, 0, p.hargaJual, '', '']);
      } else {
        for (const b of p.batches) {
          const restockLabel = b.restockDate ? formatDateOnly(b.restockDate) : b.kodeBatch;
          const bStatus = statusLabel(classifyBatchStatus(b.expiryDate, settings.expiryDaysThreshold).status);
          rows.push([
            p.nama,
            p.kategori,
            p.barcode || '',
            p.satuan,
            minStock,
            totalStock,
            sellable,
            stockStat,
            restockLabel,
            b.qty,
            b.hargaBeli,
            p.hargaJual,
            formatDateOnly(b.expiryDate),
            bStatus,
          ]);
        }
      }
    }
    sendCsv(
      res,
      'laporan-stok.csv',
      toCsv(
        ['Produk', 'Kategori', 'Barcode', 'Satuan', 'Min Stok', 'Stok Total', 'Stok Layak Jual', 'Status Stok', 'Tanggal Restock', 'Qty Batch', 'Harga Beli (Rp)', 'Harga Jual (Rp)', 'Kedaluwarsa', 'Status Batch'],
        rows
      )
    );
  })
);

/* ================== EXCEL (.XLSX) EXPORTS ================== */

router.get(
  '/finance.xlsx',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const { from, to, label } = parseDateRange(req.query.from, req.query.to);
    const range = from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : undefined;

    const [storeName, entries, sales, restocks, opCosts] = await Promise.all([
      getStoreName(storeId),
      prisma.financeEntry.findMany({ where: { storeId, ...(range ? { createdAt: range } : {}) }, orderBy: { createdAt: 'desc' } }),
      prisma.sale.findMany({ where: { storeId, ...(range ? { createdAt: range } : {}) } }),
      prisma.restock.findMany({ where: { storeId, ...(range ? { createdAt: range } : {}) } }),
      prisma.operationalCost.findMany({ where: { storeId, ...(range ? { tanggal: range } : {}) } }),
    ]);

    const summary = computeProfitSummary({
      revenue: sales.reduce((s, x) => s + x.total, 0),
      hpp: sales.reduce((s, x) => s + x.totalCost, 0),
      restockExpense: restocks.reduce((s, x) => s + x.total, 0),
      operationalCost: opCosts.reduce((s, x) => s + x.amount, 0),
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SoftSmith';
    wb.created = new Date();

    const ws = wb.addWorksheet('Laporan Keuangan');
    styleWorkbookSheet(ws, {
      title: `Laporan Keuangan - ${storeName}`,
      subtitle: `Periode: ${label} | Dicetak: ${formatDateOnly(new Date())}`,
      headers: ['Tanggal', 'Tipe', 'Sumber', 'Pemasukan (Rp)', 'Pengeluaran (Rp)', 'Catatan'],
      colWidths: [14, 14, 20, 18, 18, 42],
    });

    for (const e of entries) {
      const row = ws.addRow([
        new Date(e.createdAt),
        e.type === 'income' ? 'Pemasukan' : 'Pengeluaran',
        e.refType === 'sale' ? 'Penjualan' : e.refType === 'restock' ? 'Restock' : 'Biaya Operasional',
        e.type === 'income' ? e.amount : 0,
        e.type === 'expense' ? e.amount : 0,
        e.note || '',
      ]);
      row.getCell(1).numFmt = DATE_FMT;
      row.getCell(4).numFmt = IDR_FMT;
      row.getCell(5).numFmt = IDR_FMT;
      borderDataRow(row);
    }

    ws.addRow([]);
    const totalIn = entries.filter((e) => e.type === 'income').reduce((s, e) => s + e.amount, 0);
    const totalOut = entries.filter((e) => e.type === 'expense').reduce((s, e) => s + e.amount, 0);
    const totalRow = ws.addRow(['', '', 'TOTAL ARUS KAS', totalIn, totalOut, '']);
    totalRow.font = { bold: true };
    totalRow.getCell(4).numFmt = IDR_FMT;
    totalRow.getCell(5).numFmt = IDR_FMT;
    totalRow.eachCell({ includeEmpty: true }, (c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDF0E6' } };
    });

    const summarySheet = wb.addWorksheet('Ringkasan Laba');
    styleWorkbookSheet(summarySheet, {
      title: `Ringkasan Laba Rugi - ${storeName}`,
      subtitle: `Periode: ${label}`,
      headers: ['Komponen', 'Nominal (Rp)'],
      colWidths: [32, 22],
    });
    const summaryRows = [
      ['Total Penjualan (Pemasukan)', summary.totalIncome],
      ['HPP (Harga Pokok Penjualan)', summary.hpp],
      ['Laba Kotor', summary.grossProfit],
      ['Biaya Operasional', summary.operationalCost],
      ['Laba Bersih', summary.netProfit],
      ['Pengeluaran Restock', summary.restockExpense],
      ['Total Pengeluaran (Restock + Operasional)', summary.totalExpense],
    ];
    for (const [k, v] of summaryRows) {
      const r = summarySheet.addRow([k, v]);
      r.getCell(2).numFmt = IDR_FMT;
      if (k === 'Laba Kotor' || k === 'Laba Bersih') r.font = { bold: true };
      borderDataRow(r);
    }

    await sendXlsx(res, 'laporan-keuangan.xlsx', wb);
  })
);

router.get(
  '/stock.xlsx',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const [storeName, settings, products] = await Promise.all([
      getStoreName(storeId),
      getAlertSettings(storeId),
      prisma.product.findMany({
        where: { storeId, archivedAt: null },
        include: { batches: { where: { qty: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
        orderBy: { nama: 'asc' },
      }),
    ]);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SoftSmith';
    const ws = wb.addWorksheet('Laporan Stok');
    styleWorkbookSheet(ws, {
      title: `Laporan Stok & Kedaluwarsa - ${storeName}`,
      subtitle: `Batas min stok global: ${settings.lowStockThreshold} | Peringatan kedaluwarsa: ${settings.expiryDaysThreshold} hari | Dicetak: ${formatDateOnly(new Date())}`,
      headers: ['Produk', 'Kategori', 'Barcode', 'Satuan', 'Min Stok', 'Stok Total', 'Layak Jual', 'Status Stok', 'Tanggal Restock', 'Qty Batch', 'Harga Beli', 'Harga Jual', 'Kedaluwarsa', 'Status Batch'],
      colWidths: [28, 16, 18, 10, 10, 11, 11, 14, 15, 11, 15, 15, 14, 18],
    });

    let totalUnits = 0;
    let totalAssetValue = 0;

    for (const p of products) {
      const minStock = resolveMinStock(p, settings);
      const totalStock = p.batches.reduce((s, b) => s + b.qty, 0);
      const sellable = p.batches.filter((b) => !isBatchExpired(b.expiryDate)).reduce((s, b) => s + b.qty, 0);
      const stockStat = statusLabel(classifyStockStatus(totalStock, minStock));
      if (!p.batches.length) {
        const r = ws.addRow([p.nama, p.kategori, p.barcode || '', p.satuan, minStock, 0, 0, stockStat, '', 0, 0, p.hargaJual, '', '-']);
        r.getCell(3).numFmt = '@';
        r.getCell(11).numFmt = IDR_FMT;
        r.getCell(12).numFmt = IDR_FMT;
        borderDataRow(r);
      } else {
        for (const b of p.batches) {
          totalUnits += b.qty;
          totalAssetValue += b.qty * b.hargaBeli;
          const restockVal = b.restockDate ? new Date(b.restockDate) : b.kodeBatch;
          const bStat = statusLabel(classifyBatchStatus(b.expiryDate, settings.expiryDaysThreshold).status);
          const r = ws.addRow([
            p.nama,
            p.kategori,
            p.barcode || '',
            p.satuan,
            minStock,
            totalStock,
            sellable,
            stockStat,
            restockVal,
            b.qty,
            b.hargaBeli,
            p.hargaJual,
            b.expiryDate ? new Date(b.expiryDate) : '',
            bStat,
          ]);
          r.getCell(3).numFmt = '@';
          if (b.restockDate) r.getCell(9).numFmt = DATE_FMT;
          r.getCell(11).numFmt = IDR_FMT;
          r.getCell(12).numFmt = IDR_FMT;
          if (b.expiryDate) r.getCell(13).numFmt = DATE_FMT;
          borderDataRow(r);
        }
      }
    }

    ws.addRow([]);
    const tot = ws.addRow(['TOTAL UNIT & NILAI BELI STOK', '', '', '', '', '', '', '', '', totalUnits, totalAssetValue, '', '', '']);
    tot.font = { bold: true };
    tot.getCell(11).numFmt = IDR_FMT;
    tot.eachCell({ includeEmpty: true }, (c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDF0E6' } };
    });

    await sendXlsx(res, 'laporan-stok.xlsx', wb);
  })
);

router.get(
  '/sales.xlsx',
  asyncHandler(async (req, res) => {
    const storeId = req.user.storeId;
    const { from, to, label } = parseDateRange(req.query.from, req.query.to);
    const [storeName, sales] = await Promise.all([
      getStoreName(storeId),
      prisma.sale.findMany({
        where: {
          storeId,
          ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
        },
        include: {
          items: {
            include: {
              product: { select: { nama: true } },
              batch: { select: { kodeBatch: true, restockDate: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SoftSmith';
    const ws = wb.addWorksheet('Ringkasan Penjualan');
    styleWorkbookSheet(ws, {
      title: `Laporan Penjualan - ${storeName}`,
      subtitle: `Periode: ${label} | Dicetak: ${formatDateOnly(new Date())}`,
      headers: ['ID Transaksi', 'Tanggal', 'Metode', 'Qty', 'Subtotal Awal', 'Diskon', 'Total Akhir', 'HPP', 'Laba Kotor', 'Dibayar', 'Kembalian'],
      colWidths: [24, 13, 12, 8, 15, 13, 15, 14, 14, 14, 14],
    });

    let sumSub = 0, sumDisc = 0, sumTot = 0, sumCost = 0;
    for (const s of sales) {
      const subBefore = s.subtotalBeforeDiscount ?? s.total;
      const disc = s.totalDiscount ?? 0;
      sumSub += subBefore;
      sumDisc += disc;
      sumTot += s.total;
      sumCost += s.totalCost;
      const r = ws.addRow([
        s.id,
        new Date(s.createdAt),
        s.paymentMethod.toUpperCase(),
        s.items.reduce((sum, i) => sum + i.qty, 0),
        subBefore,
        disc,
        s.total,
        s.totalCost,
        s.total - s.totalCost,
        s.paidAmount,
        s.change,
      ]);
      r.getCell(2).numFmt = DATE_FMT;
      [5, 6, 7, 8, 9, 10, 11].forEach((ci) => { r.getCell(ci).numFmt = IDR_FMT; });
      borderDataRow(r);
    }

    ws.addRow([]);
    const tot = ws.addRow(['TOTAL', '', '', '', sumSub, sumDisc, sumTot, sumCost, sumTot - sumCost, '', '']);
    tot.font = { bold: true };
    [5, 6, 7, 8, 9].forEach((ci) => { tot.getCell(ci).numFmt = IDR_FMT; });
    tot.eachCell({ includeEmpty: true }, (c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDF0E6' } };
    });

    const detail = wb.addWorksheet('Detail Item');
    styleWorkbookSheet(detail, {
      title: `Detail Item Penjualan - ${storeName}`,
      subtitle: `Periode: ${label}`,
      headers: ['ID Transaksi', 'Tanggal', 'Produk', 'Batch / Restock', 'Qty', 'Harga Asli', 'Diskon/Unit', 'Harga Akhir', 'Subtotal'],
      colWidths: [24, 13, 28, 16, 8, 14, 14, 14, 15],
    });
    for (const s of sales) {
      for (const it of s.items) {
        const bLabel = it.batch.restockDate ? formatDateOnly(it.batch.restockDate) : it.batch.kodeBatch;
        const r = detail.addRow([
          s.id,
          new Date(s.createdAt),
          it.product.nama,
          bLabel,
          it.qty,
          it.originalPrice ?? it.price,
          it.discountAmount ?? 0,
          it.price,
          it.subtotal,
        ]);
        r.getCell(2).numFmt = DATE_FMT;
        [6, 7, 8, 9].forEach((ci) => { r.getCell(ci).numFmt = IDR_FMT; });
        borderDataRow(r);
      }
    }

    await sendXlsx(res, 'laporan-penjualan.xlsx', wb);
  })
);

export default router;
