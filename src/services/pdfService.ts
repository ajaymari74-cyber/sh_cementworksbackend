import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { env } from '../config/env.js';
import { INVOICES_DIR } from '../db/store.js';
import type { Invoice, Order, Product, Transaction } from '../types/domain.js';

function formatInr(amount: number): string {
  return `Rs. ${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export async function generateInvoicePdf(params: {
  invoice: Invoice;
  order: Order;
  transaction?: Transaction;
}): Promise<string> {
  if (!fs.existsSync(INVOICES_DIR)) {
    fs.mkdirSync(INVOICES_DIR, { recursive: true });
  }

  const fileName = `${params.invoice.invoiceNumber}.pdf`;
  const outputPath = path.join(INVOICES_DIR, fileName);

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42 });
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    // Header Banner
    doc.rect(0, 0, doc.page.width, 98).fill('#07031a');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text(env.business.name.toUpperCase(), 42, 26);
    doc.fillColor('#d8b4fe').font('Helvetica').fontSize(9.5).text(env.business.tagline, 42, 50);
    doc.fillColor('#e2e8f0').fontSize(8.5).text(`${env.business.address} | Ph: ${env.business.phone}`, 42, 66, {
      width: 380,
    });

    // Paid Badge Top Right
    doc.roundedRect(445, 28, 108, 28, 5).fill('#10b981');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11).text('PAID INVOICE', 455, 37, {
      width: 88,
      align: 'center',
    });

    // Invoice Metadata & Customer Info
    let y = 120;
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(12).text('TAX / BUSINESS INVOICE', 42, y);
    doc.font('Helvetica').fontSize(9.5).fillColor('#334155');
    doc.text(`Invoice No: ${params.invoice.invoiceNumber}`, 42, y + 20);
    doc.text(`Order No: ${params.order.orderNumber}`, 42, y + 35);
    doc.text(`Issued Date: ${new Date(params.invoice.issuedAt).toLocaleString('en-IN')}`, 42, y + 50);
    if (env.business.includeGst && env.business.gstin !== 'UNREGISTERED') {
      doc.text(`GSTIN: ${env.business.gstin}`, 42, y + 65);
    }

    // Bill To Box
    doc.roundedRect(310, y - 4, 242, 86, 6).strokeColor('#cbd5e1').lineWidth(1).stroke();
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10).text('BILL TO / DELIVERY SITE', 322, y + 6);
    doc.font('Helvetica').fontSize(9.5).fillColor('#334155');
    doc.text(params.order.customerName, 322, y + 22);
    doc.text(`Phone: ${params.order.customerPhone}`, 322, y + 36);
    doc.text(`${params.order.shippingAddress}`, 322, y + 50, { width: 220 });
    doc.text(`${params.order.shippingDistrict}, ${params.order.shippingState}`, 322, y + 65);

    // Table Header
    y = 228;
    doc.rect(42, y, 510, 24).fill('#f1f5f9');
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9.5);
    doc.text('#', 50, y + 7);
    doc.text('Product Description', 74, y + 7);
    doc.text('Qty', 310, y + 7, { width: 60, align: 'right' });
    doc.text('Unit Rate', 380, y + 7, { width: 80, align: 'right' });
    doc.text('Total', 468, y + 7, { width: 76, align: 'right' });

    y += 32;
    doc.font('Helvetica').fontSize(9.5).fillColor('#1e293b');
    params.order.items.forEach((item, index) => {
      doc.text(String(index + 1), 50, y);
      doc.text(`${item.productTitle} (${item.unitType})`, 74, y, { width: 230 });
      doc.text(String(item.quantity), 310, y, { width: 60, align: 'right' });
      doc.text(formatInr(item.unitPrice), 380, y, { width: 80, align: 'right' });
      doc.text(formatInr(item.lineTotal), 468, y, { width: 76, align: 'right' });
      y += 24;
      doc.moveTo(42, y - 5).lineTo(552, y - 5).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
    });

    // Totals Summary
    y += 14;
    const labelX = 340;
    const valX = 452;
    const valW = 92;

    doc.font('Helvetica').fontSize(9.5).fillColor('#334155');
    doc.text('Subtotal:', labelX, y);
    doc.text(formatInr(params.invoice.subtotal), valX, y, { width: valW, align: 'right' });
    y += 18;

    if (params.invoice.discountAmount > 0) {
      doc.fillColor('#059669').text(`Offer Discount (${params.order.offerCode || 'PROMO'}):`, labelX, y);
      doc.text(`- ${formatInr(params.invoice.discountAmount)}`, valX, y, { width: valW, align: 'right' });
      y += 18;
      doc.fillColor('#334155');
    }

    doc.text(`State Shipping (${params.order.shippingState}):`, labelX, y);
    doc.text(
      params.invoice.shippingAmount === 0 ? 'FREE' : formatInr(params.invoice.shippingAmount),
      valX,
      y,
      { width: valW, align: 'right' }
    );
    y += 18;

    if (params.invoice.taxAmount > 0) {
      doc.text('GST (18%):', labelX, y);
      doc.text(formatInr(params.invoice.taxAmount), valX, y, { width: valW, align: 'right' });
      y += 18;
    }

    doc.rect(labelX - 10, y + 2, 222, 28).fill('#07031a');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11);
    doc.text('TOTAL PAID:', labelX, y + 10);
    doc.text(formatInr(params.invoice.totalAmount), valX, y + 10, { width: valW, align: 'right' });

    // Payment Audit Footer
    y += 56;
    doc.roundedRect(42, y, 510, 56, 6).fill('#f8fafc').strokeColor('#cbd5e1').stroke();
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9.5).text('VERIFIED PAYMENT DETAILS', 54, y + 10);
    doc.font('Helvetica').fontSize(9).fillColor('#334155');
    doc.text(
      `Gateway: ${params.transaction?.gateway || 'RAZORPAY'}  |  Method: ${(params.transaction?.method || 'UPI').toUpperCase()}  |  Payment ID: ${params.transaction?.gatewayPaymentId || 'N/A'}`,
      54,
      y + 28
    );

    doc.fillColor('#64748b').fontSize(8.5).text(
      'Thank you for choosing Sri Hrish Cement Works. This is a computer-generated verified payment invoice.',
      42,
      760,
      { align: 'center', width: 510 }
    );

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });

  return `/uploads/invoices/${fileName}`;
}

export async function generateCatalogBrochurePdfBuffer(products: Product[]): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(0, 0, doc.page.width, 96).fill('#07031a');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text('SRI HRISH CEMENT WORKS', 42, 26);
    doc.fillColor('#d8b4fe').font('Helvetica').fontSize(10).text('Official 2026 Precast Concrete Product Catalog & Rate Card', 42, 52);
    doc.fillColor('#e2e8f0').fontSize(8.5).text(`${env.business.address} | Ph: ${env.business.phone}`, 42, 70);

    let y = 120;
    for (const prod of products) {
      if (y > 680) {
        doc.addPage();
        y = 50;
      }
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(13).text(prod.title, 42, y);
      doc.fillColor('#4e3f6e').font('Helvetica-Bold').fontSize(10.5).text(
        `${formatInr(prod.unitPrice)} / ${prod.unitType}  •  ${prod.grade}`,
        42,
        y + 18
      );
      doc.fillColor('#334155').font('Helvetica').fontSize(9.5).text(prod.desc, 42, y + 35, { width: 510 });
      y += 88;
      doc.moveTo(42, y - 10).lineTo(552, y - 10).strokeColor('#e2e8f0').stroke();
    }

    doc.end();
  });
}

export async function generateReportPdfBuffer(params: {
  title: string;
  headers: string[];
  rows: string[][];
  summaryLine: string;
}): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fillColor('#07031a').font('Helvetica-Bold').fontSize(16).text(env.business.name, 36, 36);
    doc.fontSize(12).fillColor('#4e3f6e').text(params.title, 36, 58);
    doc.font('Helvetica').fontSize(9).fillColor('#475569').text(
      `Generated: ${new Date().toLocaleString('en-IN')} | ${params.summaryLine}`,
      36,
      76
    );

    let y = 104;
    const colW = Math.floor(520 / params.headers.length);

    doc.rect(36, y, 520, 22).fill('#07031a');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5);
    params.headers.forEach((h, i) => {
      doc.text(h, 40 + i * colW, y + 7, { width: colW - 6 });
    });

    y += 28;
    doc.font('Helvetica').fontSize(8.5).fillColor('#0f172a');
    for (const row of params.rows) {
      if (y > 760) {
        doc.addPage();
        y = 40;
      }
      row.forEach((cell, i) => {
        doc.text(String(cell ?? ''), 40 + i * colW, y, { width: colW - 6 });
      });
      y += 20;
      doc.moveTo(36, y - 4).lineTo(556, y - 4).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
    }

    doc.end();
  });
}
