import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { INVOICES_DIR, readDb, updateDb } from '../db/store.js';
import {
  requireCustomer,
  signCustomerToken,
  type CustomerAuthenticatedRequest,
} from '../middleware/auth.js';
import { getOrCreateDailyAnalytics, logActivity, pushNotification, todayIsoDate } from '../services/audit.js';
import { finalizeSuccessfulPayment, getRazorpayClient, verifyRazorpayPaymentSignature } from '../services/paymentService.js';
import { generateCatalogBrochurePdfBuffer, generateInvoicePdf } from '../services/pdfService.js';
import { calculateOrderQuote } from '../services/pricing.js';
import { sanitizePhone, sanitizeText } from '../services/sanitize.js';

export const publicRouter = Router();

function safeCustomerView(c: {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  district?: string;
  state: string;
  gstin?: string;
  totalOrders: number;
  totalSpent: number;
  createdAt: string;
}) {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    email: c.email || '',
    address: c.address || '',
    district: c.district || '',
    state: c.state || 'Tamil Nadu',
    gstin: c.gstin || '',
    totalOrders: c.totalOrders,
    totalSpent: c.totalSpent,
    createdAt: c.createdAt,
  };
}

// 1. Live Bootstrap Data (ALL images, slides, products, offers, assets fetched from DB)
publicRouter.get('/bootstrap', (_req, res) => {
  const db = readDb();
  const activeProducts = db.products
    .filter((p) => p.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const activeSlides = db.heroSlides
    .filter((s) => s.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const activeProjects = db.projectImages
    .filter((p) => p.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const approvedReviews = db.reviews.filter((r) => r.status === 'APPROVED');
  const activeOffers = db.offers.filter((o) => o.isActive);
  const bannerOffer = activeOffers.find((o) => o.showInBanner) || null;
  const activeBrochure = db.brochures.find((b) => b.isActive) || db.brochures[0] || null;
  const shippingRules = db.shippingRules.filter((s) => s.isServiceable);

  res.json({
    siteAssets: db.siteAssets,
    products: activeProducts,
    heroSlides: activeSlides,
    projectImages: activeProjects,
    reviews: approvedReviews,
    bannerOffer,
    offers: activeOffers,
    activeBrochure,
    shippingRules,
  });
});

// 2. Customer Authentication (Sanitized + Password Hashing + OTP Login)
const registerSchema = z.object({
  name: z.string().min(2, 'Full name is required'),
  phone: z.string().regex(/^[6-9]\d{9}$/, 'Valid 10-digit Indian mobile number is required'),
  email: z.string().email().optional().or(z.literal('')),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  address: z.string().optional(),
  district: z.string().optional(),
  state: z.string().optional(),
});

publicRouter.post('/customers/register', (req, res) => {
  const parsed = registerSchema.safeParse({
    ...req.body,
    phone: sanitizePhone(String(req.body?.phone || '')),
    name: sanitizeText(String(req.body?.name || '')),
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration fields' });
    return;
  }

  try {
    const customer = updateDb((db) => {
      const nowIso = new Date().toISOString();
      const existing = db.customers.find((c) => c.phone === parsed.data.phone);
      if (existing && existing.passwordHash) {
        throw new Error('An account with this mobile number already exists. Please log in.');
      }

      const passwordHash = bcrypt.hashSync(parsed.data.password, 10);
      if (existing) {
        existing.name = parsed.data.name;
        existing.email = parsed.data.email ? sanitizeText(parsed.data.email) : existing.email;
        existing.passwordHash = passwordHash;
        existing.address = parsed.data.address ? sanitizeText(parsed.data.address) : existing.address;
        existing.district = parsed.data.district ? sanitizeText(parsed.data.district) : existing.district;
        existing.state = parsed.data.state ? sanitizeText(parsed.data.state) : existing.state;
        existing.updatedAt = nowIso;
        return existing;
      }

      const created = {
        id: `cust-${crypto.randomUUID().slice(0, 8)}`,
        name: parsed.data.name,
        phone: parsed.data.phone,
        email: parsed.data.email ? sanitizeText(parsed.data.email) : undefined,
        passwordHash,
        address: parsed.data.address ? sanitizeText(parsed.data.address) : '',
        district: parsed.data.district ? sanitizeText(parsed.data.district) : 'Tenkasi',
        state: parsed.data.state ? sanitizeText(parsed.data.state) : 'Tamil Nadu',
        totalOrders: 0,
        totalSpent: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.customers.unshift(created);
      logActivity(db, {
        actorName: created.name,
        action: 'REGISTER',
        entityType: 'CUSTOMER',
        entityId: created.id,
        summary: `New customer registered: ${created.name} (${created.phone})`,
      });
      return created;
    });

    const token = signCustomerToken({
      customerId: customer.id,
      phone: customer.phone,
      name: customer.name,
      role: 'CUSTOMER',
    });

    res.status(201).json({ token, customer: safeCustomerView(customer) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Registration failed' });
  }
});

publicRouter.post('/customers/login', (req, res) => {
  const phone = sanitizePhone(String(req.body?.phone || ''));
  const password = String(req.body?.password || '');
  if (!/^[6-9]\d{9}$/.test(phone) || password.length < 4) {
    res.status(400).json({ error: 'Valid 10-digit mobile number and password required' });
    return;
  }

  const db = readDb();
  const customer = db.customers.find((c) => c.phone === phone);
  if (!customer || !customer.passwordHash || !bcrypt.compareSync(password, customer.passwordHash)) {
    res.status(401).json({ error: 'Invalid mobile number or password' });
    return;
  }

  const token = signCustomerToken({
    customerId: customer.id,
    phone: customer.phone,
    name: customer.name,
    role: 'CUSTOMER',
  });
  res.json({ token, customer: safeCustomerView(customer) });
});

publicRouter.post('/customers/send-otp', (req, res) => {
  const phone = sanitizePhone(String(req.body?.phone || ''));
  if (!/^[6-9]\d{9}$/.test(phone)) {
    res.status(400).json({ error: 'Valid 10-digit mobile number required' });
    return;
  }

  const otpCode = String(crypto.randomInt(100000, 999999));
  const otpHash = bcrypt.hashSync(otpCode, 8);
  const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  updateDb((db) => {
    let customer = db.customers.find((c) => c.phone === phone);
    const nowIso = new Date().toISOString();
    if (!customer) {
      customer = {
        id: `cust-${crypto.randomUUID().slice(0, 8)}`,
        name: `Customer ${phone.slice(-4)}`,
        phone,
        state: 'Tamil Nadu',
        district: 'Tenkasi',
        totalOrders: 0,
        totalSpent: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.customers.unshift(customer);
    }
    customer.otpHash = otpHash;
    customer.otpExpiresAt = otpExpiresAt;
  });

  // In production SMS/Email provider (MSG91 / Resend) sends otpCode.
  // In local dev/demo mode we return demoOtp so the developer/user can verify immediately.
  res.json({
    sent: true,
    message: '6-digit verification OTP generated (valid for 10 minutes).',
    demoOtp: env.nodeEnv !== 'production' || env.razorpayDemoMode ? otpCode : undefined,
  });
});

publicRouter.post('/customers/verify-otp', (req, res) => {
  const phone = sanitizePhone(String(req.body?.phone || ''));
  const otp = String(req.body?.otp || '').trim();
  const db = readDb();
  const customer = db.customers.find((c) => c.phone === phone);

  if (
    !customer ||
    !customer.otpHash ||
    !customer.otpExpiresAt ||
    new Date(customer.otpExpiresAt).getTime() < Date.now() ||
    !bcrypt.compareSync(otp, customer.otpHash)
  ) {
    res.status(401).json({ error: 'Invalid or expired OTP code' });
    return;
  }

  updateDb((draft) => {
    const target = draft.customers.find((c) => c.id === customer.id);
    if (target) {
      target.otpHash = undefined;
      target.otpExpiresAt = undefined;
    }
  });

  const token = signCustomerToken({
    customerId: customer.id,
    phone: customer.phone,
    name: customer.name,
    role: 'CUSTOMER',
  });
  res.json({ token, customer: safeCustomerView(customer) });
});

publicRouter.get('/customers/me', requireCustomer, (req: CustomerAuthenticatedRequest, res) => {
  const db = readDb();
  const customer = db.customers.find((c) => c.id === req.customer?.customerId);
  if (!customer) {
    res.status(404).json({ error: 'Customer profile not found' });
    return;
  }
  res.json({ customer: safeCustomerView(customer) });
});

publicRouter.put('/customers/me', requireCustomer, (req: CustomerAuthenticatedRequest, res) => {
  const updated = updateDb((db) => {
    const customer = db.customers.find((c) => c.id === req.customer?.customerId);
    if (!customer) return null;
    if (req.body?.name) customer.name = sanitizeText(String(req.body.name));
    if (req.body?.email !== undefined) customer.email = sanitizeText(String(req.body.email));
    if (req.body?.address !== undefined) customer.address = sanitizeText(String(req.body.address));
    if (req.body?.district !== undefined) customer.district = sanitizeText(String(req.body.district));
    if (req.body?.state !== undefined) customer.state = sanitizeText(String(req.body.state));
    if (req.body?.gstin !== undefined) customer.gstin = sanitizeText(String(req.body.gstin)).toUpperCase();
    customer.updatedAt = new Date().toISOString();
    return safeCustomerView(customer);
  });
  if (!updated) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }
  res.json({ customer: updated });
});

publicRouter.get('/customers/my-orders', requireCustomer, (req: CustomerAuthenticatedRequest, res) => {
  const db = readDb();
  const orders = db.orders
    .filter((o) => o.customerId === req.customer?.customerId || o.customerPhone === req.customer?.phone)
    .map((o) => {
      const inv = db.invoices.find((i) => i.orderId === o.id);
      return {
        ...o,
        invoiceNumber: inv?.invoiceNumber || null,
        invoiceDownloadUrl:
          o.paymentStatus === 'PAID'
            ? `/api/public/orders/${o.orderNumber}/invoice?token=${o.accessToken}`
            : null,
      };
    });
  res.json(orders);
});

// 3. Daily Customer Visit Counter
publicRouter.post('/track-visit', (req, res) => {
  const visitorId = typeof req.body?.visitorId === 'string' && req.body.visitorId.trim()
    ? sanitizeText(req.body.visitorId).slice(0, 64)
    : crypto.randomUUID();

  const stats = updateDb((db) => {
    const today = getOrCreateDailyAnalytics(db, todayIsoDate());
    today.visitCount += 1;
    if (!today.uniqueVisitors.includes(visitorId)) {
      today.uniqueVisitors.push(visitorId);
    }
    return {
      statDate: today.statDate,
      visitCount: today.visitCount,
      uniqueVisitors: today.uniqueVisitors.length,
    };
  });

  res.json(stats);
});

// 4. Live Order Price & State Shipping Quote Preview
const quoteSchema = z.object({
  items: z.array(z.object({ productId: z.string(), quantity: z.number().positive() })).min(1),
  shippingState: z.string().min(2),
  shippingDistrict: z.string().min(2),
  offerCode: z.string().optional(),
});

publicRouter.post('/quote', (req, res) => {
  const parsed = quoteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid quote input' });
    return;
  }

  try {
    const db = readDb();
    const quote = calculateOrderQuote(db, parsed.data);
    res.json({
      subtotal: quote.subtotal,
      discountAmount: quote.discountAmount,
      shippingAmount: quote.shippingAmount,
      taxAmount: quote.taxAmount,
      totalAmount: quote.totalAmount,
      estimatedDays: quote.shippingRule.estimatedDays,
      appliedOfferCode: quote.appliedOffer?.code || null,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Quote calculation failed' });
  }
});

// 5. Create Customer Order + Razorpay Payment Order
const checkoutSchema = z.object({
  customerName: z.string().min(2, 'Full name is required'),
  customerPhone: z.string().regex(/^[6-9]\d{9}$/, 'Valid 10-digit Indian mobile number is required'),
  customerEmail: z.string().email().optional().or(z.literal('')),
  shippingState: z.string().min(2),
  shippingDistrict: z.string().min(2),
  shippingAddress: z.string().min(5, 'Delivery address is required'),
  orderNotes: z.string().optional(),
  offerCode: z.string().optional(),
  items: z.array(z.object({ productId: z.string(), quantity: z.number().positive() })).min(1),
});

publicRouter.post('/orders/checkout', async (req, res) => {
  const parsed = checkoutSchema.safeParse({
    ...req.body,
    customerName: sanitizeText(String(req.body?.customerName || '')),
    customerPhone: sanitizePhone(String(req.body?.customerPhone || '')),
    shippingAddress: sanitizeText(String(req.body?.shippingAddress || '')),
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid checkout fields' });
    return;
  }

  const data = parsed.data;
  try {
    const { order, quote } = updateDb((db) => {
      const calculated = calculateOrderQuote(db, {
        items: data.items,
        shippingState: data.shippingState,
        shippingDistrict: data.shippingDistrict,
        offerCode: data.offerCode,
      });

      const nowIso = new Date().toISOString();
      let customer = db.customers.find((c) => c.phone === data.customerPhone);
      if (!customer) {
        customer = {
          id: `cust-${crypto.randomUUID().slice(0, 8)}`,
          name: data.customerName,
          phone: data.customerPhone,
          email: data.customerEmail || undefined,
          address: data.shippingAddress,
          district: data.shippingDistrict,
          state: data.shippingState,
          totalOrders: 0,
          totalSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        db.customers.unshift(customer);
      } else {
        customer.name = data.customerName;
        if (data.customerEmail) customer.email = data.customerEmail;
        customer.address = data.shippingAddress;
        customer.district = data.shippingDistrict;
        customer.state = data.shippingState;
        customer.updatedAt = nowIso;
      }

      db.counters.orderSeq += 1;
      const orderNumber = `ORD-${new Date().getFullYear()}-${String(db.counters.orderSeq).padStart(4, '0')}`;
      const newOrder = {
        id: `ord-${crypto.randomUUID().slice(0, 8)}`,
        orderNumber,
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone,
        customerEmail: customer.email,
        offerId: calculated.appliedOffer?.id,
        offerCode: calculated.appliedOffer?.code,
        items: calculated.items,
        subtotal: calculated.subtotal,
        discountAmount: calculated.discountAmount,
        shippingAmount: calculated.shippingAmount,
        taxAmount: calculated.taxAmount,
        totalAmount: calculated.totalAmount,
        shippingState: data.shippingState,
        shippingDistrict: data.shippingDistrict,
        shippingAddress: data.shippingAddress,
        orderNotes: data.orderNotes ? sanitizeText(data.orderNotes) : undefined,
        orderStatus: 'PENDING_PAYMENT' as const,
        paymentStatus: 'UNPAID' as const,
        accessToken: crypto.randomBytes(16).toString('hex'),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.orders.unshift(newOrder);

      const analytics = getOrCreateDailyAnalytics(db, todayIsoDate());
      analytics.orderCount += 1;

      pushNotification(db, {
        title: `New Order Started: ${orderNumber}`,
        message: `${customer.name} placed an order of ₹${calculated.totalAmount.toLocaleString('en-IN')} (${data.shippingState}).`,
        type: 'ORDER',
        referenceId: newOrder.id,
      });

      return { order: newOrder, quote: calculated };
    });

    const amountInPaise = Math.round(quote.totalAmount * 100);
    const rzp = getRazorpayClient();

    let gatewayOrderId = `order_demo_${crypto.randomBytes(6).toString('hex')}`;
    if (rzp && !env.razorpayDemoMode) {
      const rzpOrder = await rzp.orders.create({
        amount: amountInPaise,
        currency: 'INR',
        receipt: order.orderNumber,
        notes: {
          internalOrderId: order.id,
          orderNumber: order.orderNumber,
          customerPhone: order.customerPhone,
        },
      });
      gatewayOrderId = rzpOrder.id;
    }

    updateDb((db) => {
      db.transactions.unshift({
        id: `txn-${crypto.randomUUID().slice(0, 8)}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        gateway: 'RAZORPAY',
        gatewayOrderId,
        amount: order.totalAmount,
        currency: 'INR',
        status: 'CREATED',
        createdAt: new Date().toISOString(),
      });
    });

    res.status(201).json({
      orderId: order.id,
      orderNumber: order.orderNumber,
      accessToken: order.accessToken,
      amount: order.totalAmount,
      amountInPaise,
      currency: 'INR',
      razorpayOrderId: gatewayOrderId,
      razorpayKeyId: env.razorpayKeyId || 'rzp_test_demo',
      demoMode: env.razorpayDemoMode,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Checkout failed' });
  }
});

// 6. Verify Razorpay Payment & Auto-Generate Invoice PDF
const verifyPaymentSchema = z.object({
  orderId: z.string(),
  razorpayOrderId: z.string(),
  razorpayPaymentId: z.string(),
  razorpaySignature: z.string(),
  method: z.string().optional(),
});

publicRouter.post('/payments/verify', async (req, res) => {
  const parsed = verifyPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payment verification payload' });
    return;
  }

  const { orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature, method } = parsed.data;
  const valid = verifyRazorpayPaymentSignature({
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
  });

  if (!valid) {
    res.status(400).json({ error: 'Payment signature verification failed. Transaction rejected.' });
    return;
  }

  try {
    const finalized = await finalizeSuccessfulPayment({
      orderId,
      gatewayOrderId: razorpayOrderId,
      gatewayPaymentId: razorpayPaymentId,
      method: method || 'upi',
      gateway: 'RAZORPAY',
      actorName: 'Razorpay Checkout',
    });

    res.json({
      success: true,
      order: finalized.order,
      transaction: finalized.transaction,
      invoice: finalized.invoice,
      invoiceDownloadUrl: `/api/public/orders/${finalized.order.orderNumber}/invoice?token=${finalized.order.accessToken}`,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Payment finalization failed' });
  }
});

// 7. Download Customer Invoice PDF
publicRouter.get('/orders/:orderNumber/invoice', async (req, res) => {
  const { orderNumber } = req.params;
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const db = readDb();
  const order = db.orders.find((o) => o.orderNumber === orderNumber);

  if (!order || order.accessToken !== token) {
    res.status(404).json({ error: 'Invoice not found or invalid access token' });
    return;
  }

  if (order.paymentStatus !== 'PAID') {
    res.status(400).json({ error: 'Invoice is only generated for paid orders' });
    return;
  }

  let invoice = db.invoices.find((inv) => inv.orderId === order.id);
  const txn = db.transactions.find((t) => t.orderId === order.id && t.status === 'CAPTURED');
  if (!invoice) {
    invoice = {
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      invoiceNumber: `SHCW-${new Date().getFullYear()}-${String(db.counters.invoiceSeq + 1).padStart(4, '0')}`,
      orderId: order.id,
      orderNumber: order.orderNumber,
      transactionId: txn?.id,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      pdfUrl: '',
      subtotal: order.subtotal,
      discountAmount: order.discountAmount,
      shippingAmount: order.shippingAmount,
      taxAmount: order.taxAmount,
      totalAmount: order.totalAmount,
      issuedAt: order.updatedAt,
    };
  }

  const pdfPath = path.join(INVOICES_DIR, `${invoice.invoiceNumber}.pdf`);
  if (!fs.existsSync(pdfPath)) {
    await generateInvoicePdf({ invoice, order, transaction: txn });
  }

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
  fs.createReadStream(pdfPath).pipe(res);
});

// 8. Submit Customer Review (Moderated by Admin)
const reviewSchema = z.object({
  name: z.string().min(2),
  location: z.string().min(2),
  role: z.string().optional(),
  stars: z.number().int().min(1).max(5),
  quote: z.string().min(10, 'Please share a brief review (at least 10 characters)'),
});

publicRouter.post('/reviews', (req, res) => {
  const parsed = reviewSchema.safeParse({
    ...req.body,
    name: sanitizeText(String(req.body?.name || '')),
    location: sanitizeText(String(req.body?.location || '')),
    quote: sanitizeText(String(req.body?.quote || '')),
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review' });
    return;
  }

  const review = updateDb((db) => {
    const created = {
      id: `rev-${crypto.randomUUID().slice(0, 8)}`,
      name: parsed.data.name,
      location: parsed.data.location,
      role: parsed.data.role ? sanitizeText(parsed.data.role) : 'Verified Customer',
      stars: parsed.data.stars,
      quote: parsed.data.quote,
      image: '/images/testimonila/client_ajay_m.jpg',
      status: 'PENDING' as const,
      createdAt: new Date().toISOString(),
    };
    db.reviews.unshift(created);
    pushNotification(db, {
      title: `New ${created.stars}★ Customer Review`,
      message: `${created.name} (${created.location}) submitted a review awaiting approval.`,
      type: 'REVIEW',
      referenceId: created.id,
    });
    return created;
  });

  res.status(201).json({
    message: 'Thank you! Your review has been submitted for approval.',
    review,
  });
});

// 9. Save Enquiry to CRM
const enquirySchema = z.object({
  name: z.string().optional(),
  phone: z.string().min(8, 'Phone number is required'),
  district: z.string().min(2),
  productName: z.string().min(2),
  projectScope: z.string().optional(),
});

publicRouter.post('/enquiries', (req, res) => {
  const parsed = enquirySchema.safeParse({
    ...req.body,
    name: req.body?.name ? sanitizeText(String(req.body.name)) : undefined,
    phone: sanitizePhone(String(req.body?.phone || '')),
    district: sanitizeText(String(req.body?.district || '')),
    productName: sanitizeText(String(req.body?.productName || '')),
    projectScope: req.body?.projectScope ? sanitizeText(String(req.body.projectScope)) : undefined,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid enquiry' });
    return;
  }

  const enquiry = updateDb((db) => {
    const created = {
      id: `enq-${crypto.randomUUID().slice(0, 8)}`,
      name: parsed.data.name || 'Website Visitor',
      phone: parsed.data.phone,
      district: parsed.data.district,
      productName: parsed.data.productName,
      projectScope: parsed.data.projectScope,
      status: 'NEW' as const,
      createdAt: new Date().toISOString(),
    };
    db.enquiries.unshift(created);
    pushNotification(db, {
      title: 'New Quote Enquiry',
      message: `${created.name} (${created.phone}) asked about ${created.productName} in ${created.district}.`,
      type: 'ENQUIRY',
      referenceId: created.id,
    });
    logActivity(db, {
      actorName: created.name,
      action: 'CREATE',
      entityType: 'ENQUIRY',
      entityId: created.id,
      summary: `New enquiry from ${created.phone} for ${created.productName}`,
    });
    return created;
  });

  res.status(201).json(enquiry);
});

// 10. Save Brochure Lead & Return Active Brochure PDF
const brochureLeadSchema = z.object({
  name: z.string().min(2),
  phone: z.string().min(8),
  email: z.string().optional(),
  product: z.string().min(2),
  location: z.string().optional(),
  boundaryLength: z.string().optional(),
});

publicRouter.post('/brochure-leads', (req, res) => {
  const parsed = brochureLeadSchema.safeParse({
    ...req.body,
    name: sanitizeText(String(req.body?.name || '')),
    phone: sanitizePhone(String(req.body?.phone || '')),
    product: sanitizeText(String(req.body?.product || '')),
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid lead form' });
    return;
  }

  const result = updateDb((db) => {
    const activeBrochure = db.brochures.find((b) => b.isActive) || db.brochures[0];
    const lead = {
      id: `lead-${crypto.randomUUID().slice(0, 8)}`,
      brochureId: activeBrochure?.id,
      name: parsed.data.name,
      phone: parsed.data.phone,
      email: parsed.data.email ? sanitizeText(parsed.data.email) : undefined,
      product: parsed.data.product,
      location: parsed.data.location ? sanitizeText(parsed.data.location) : undefined,
      boundaryLength: parsed.data.boundaryLength,
      createdAt: new Date().toISOString(),
    };
    db.brochureLeads.unshift(lead);
    pushNotification(db, {
      title: 'New Brochure Download Lead',
      message: `${lead.name} (${lead.phone}) downloaded catalog for ${lead.product}.`,
      type: 'BROCHURE',
      referenceId: lead.id,
    });
    return { lead, brochureUrl: activeBrochure?.fileUrl || '/api/public/brochure/default-pdf' };
  });

  res.status(201).json(result);
});

publicRouter.get('/brochure/default-pdf', async (_req, res) => {
  const db = readDb();
  const activeProducts = db.products.filter((p) => p.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  const buffer = await generateCatalogBrochurePdfBuffer(activeProducts);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="Sri-Hrish-Cement-Works-Catalog-2026.pdf"');
  res.send(buffer);
});
