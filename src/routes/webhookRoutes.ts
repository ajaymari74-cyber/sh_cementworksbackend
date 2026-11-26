import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { readDb, updateDb } from '../db/store.js';
import { pushNotification } from '../services/audit.js';
import { finalizeSuccessfulPayment, verifyRazorpayWebhookSignature } from '../services/paymentService.js';

export const webhookRouter = Router();

interface RawBodyRequest extends Request {
  rawBody?: string;
}

webhookRouter.post('/razorpay', async (req: RawBodyRequest, res) => {
  const signature = String(req.headers['x-razorpay-signature'] || '');
  const rawBody = req.rawBody || JSON.stringify(req.body);

  if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
    res.status(400).json({ error: 'Invalid Razorpay webhook signature' });
    return;
  }

  const event = req.body as {
    event?: string;
    payload?: {
      payment?: {
        entity?: {
          id: string;
          order_id: string;
          method?: string;
          amount?: number;
        };
      };
    };
  };

  const payment = event.payload?.payment?.entity;
  if (!payment) {
    res.json({ received: true });
    return;
  }

  const db = readDb();
  const existingTxn = db.transactions.find((t) => t.gatewayOrderId === payment.order_id);

  if (event.event === 'payment.captured' && existingTxn) {
    await finalizeSuccessfulPayment({
      orderId: existingTxn.orderId,
      gatewayOrderId: payment.order_id,
      gatewayPaymentId: payment.id,
      method: payment.method || 'upi',
      gateway: 'RAZORPAY',
      actorName: 'Razorpay Webhook',
    });
  } else if (event.event === 'payment.failed' && existingTxn) {
    updateDb((draft) => {
      const order = draft.orders.find((o) => o.id === existingTxn.orderId);
      if (order && order.paymentStatus !== 'PAID') {
        order.paymentStatus = 'FAILED';
        order.updatedAt = new Date().toISOString();
      }
      draft.transactions.unshift({
        id: `txn-${crypto.randomUUID().slice(0, 8)}`,
        orderId: existingTxn.orderId,
        orderNumber: existingTxn.orderNumber,
        customerName: existingTxn.customerName,
        gateway: 'RAZORPAY',
        gatewayOrderId: payment.order_id,
        gatewayPaymentId: payment.id,
        amount: existingTxn.amount,
        currency: 'INR',
        method: payment.method,
        status: 'FAILED',
        createdAt: new Date().toISOString(),
      });
      pushNotification(draft, {
        title: `Payment Failed: ${existingTxn.orderNumber}`,
        message: `Customer ${existingTxn.customerName}'s payment attempt failed.`,
        type: 'PAYMENT',
        referenceId: existingTxn.orderId,
      });
    });
  }

  res.json({ received: true });
});
