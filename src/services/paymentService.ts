import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { env } from '../config/env.js';
import { updateDb } from '../db/store.js';
import type { Invoice, Order, Transaction } from '../types/domain.js';
import { getOrCreateDailyAnalytics, logActivity, pushNotification } from './audit.js';
import { generateInvoicePdf } from './pdfService.js';

export function getRazorpayClient(): Razorpay | null {
  if (!env.razorpayKeyId || !env.razorpayKeySecret) return null;
  return new Razorpay({
    key_id: env.razorpayKeyId,
    key_secret: env.razorpayKeySecret,
  });
}

export function verifyRazorpayPaymentSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): boolean {
  if (env.razorpayDemoMode && params.razorpaySignature.startsWith('demo_sig_')) {
    return true;
  }
  if (!env.razorpayKeySecret) return false;

  const expected = crypto
    .createHmac('sha256', env.razorpayKeySecret)
    .update(`${params.razorpayOrderId}|${params.razorpayPaymentId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(params.razorpaySignature, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export function verifyRazorpayWebhookSignature(rawBody: string, signatureHeader: string): boolean {
  if (!env.razorpayWebhookSecret || !signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', env.razorpayWebhookSecret)
    .update(rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export async function finalizeSuccessfulPayment(params: {
  orderId: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  method?: string;
  gateway?: Transaction['gateway'];
  actorName?: string;
}): Promise<{ order: Order; transaction: Transaction; invoice: Invoice }> {
  // 1. Idempotent DB update inside atomic updateDb
  const result = updateDb((db) => {
    const order = db.orders.find((o) => o.id === params.orderId);
    if (!order) throw new Error('Order not found');

    // If this payment ID was already captured, return existing invoice/transaction cleanly
    const existingTxn = db.transactions.find(
      (t) => t.gatewayPaymentId === params.gatewayPaymentId && t.status === 'CAPTURED'
    );
    const existingInv = db.invoices.find((inv) => inv.orderId === order.id);
    if (existingTxn && existingInv) {
      return { order, transaction: existingTxn, invoice: existingInv, alreadyProcessed: true };
    }

    const nowIso = new Date().toISOString();
    order.paymentStatus = 'PAID';
    if (order.orderStatus === 'PENDING_PAYMENT') {
      order.orderStatus = 'CONFIRMED';
    }
    order.updatedAt = nowIso;

    const txn: Transaction = {
      id: `txn-${crypto.randomUUID().slice(0, 8)}`,
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      gateway: params.gateway || 'RAZORPAY',
      gatewayOrderId: params.gatewayOrderId,
      gatewayPaymentId: params.gatewayPaymentId,
      amount: order.totalAmount,
      currency: 'INR',
      method: params.method || 'upi',
      status: 'CAPTURED',
      createdAt: nowIso,
    };
    db.transactions.unshift(txn);

    // Update customer lifetime spend
    const customer = db.customers.find((c) => c.id === order.customerId);
    if (customer) {
      customer.totalOrders += 1;
      customer.totalSpent = Math.round((customer.totalSpent + order.totalAmount) * 100) / 100;
      customer.updatedAt = nowIso;
    }

    // Update daily analytics revenue & paid order count
    const statDate = order.createdAt.slice(0, 10);
    const analytics = getOrCreateDailyAnalytics(db, statDate);
    analytics.paidOrderCount += 1;
    analytics.grossRevenue = Math.round((analytics.grossRevenue + order.totalAmount) * 100) / 100;

    // Generate sequential invoice record
    db.counters.invoiceSeq += 1;
    const invoiceNumber = `SHCW-${new Date().getFullYear()}-${String(db.counters.invoiceSeq).padStart(4, '0')}`;
    const invoice: Invoice = {
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      invoiceNumber,
      orderId: order.id,
      orderNumber: order.orderNumber,
      transactionId: txn.id,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      pdfUrl: `/uploads/invoices/${invoiceNumber}.pdf`,
      subtotal: order.subtotal,
      discountAmount: order.discountAmount,
      shippingAmount: order.shippingAmount,
      taxAmount: order.taxAmount,
      totalAmount: order.totalAmount,
      issuedAt: nowIso,
    };
    db.invoices.unshift(invoice);

    pushNotification(db, {
      title: `Payment Received: ₹${order.totalAmount.toLocaleString('en-IN')}`,
      message: `${order.customerName} paid for ${order.orderNumber} (${invoiceNumber} PDF ready).`,
      type: 'PAYMENT',
      referenceId: order.id,
    });

    logActivity(db, {
      actorName: params.actorName || 'Payment Gateway',
      action: 'PAYMENT_CAPTURED',
      entityType: 'ORDER',
      entityId: order.id,
      summary: `Captured ₹${order.totalAmount} for ${order.orderNumber}; generated ${invoiceNumber}`,
    });

    return { order, transaction: txn, invoice, alreadyProcessed: false };
  });

  // 2. Generate physical Invoice PDF outside synchronous DB lock
  const pdfUrl = await generateInvoicePdf({
    invoice: result.invoice,
    order: result.order,
    transaction: result.transaction,
  });

  if (pdfUrl !== result.invoice.pdfUrl) {
    updateDb((db) => {
      const inv = db.invoices.find((i) => i.id === result.invoice.id);
      if (inv) inv.pdfUrl = pdfUrl;
    });
    result.invoice.pdfUrl = pdfUrl;
  }

  return {
    order: result.order,
    transaction: result.transaction,
    invoice: result.invoice,
  };
}
