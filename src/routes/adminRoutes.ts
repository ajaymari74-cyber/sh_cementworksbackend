import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { INVOICES_DIR, readDb, updateDb, UPLOADS_DIR, writeDb } from '../db/store.js';
import { requireAdmin, requireRole, signAdminToken, type AuthenticatedRequest } from '../middleware/auth.js';
import { getOrCreateDailyAnalytics, logActivity, pushNotification, todayIsoDate } from '../services/audit.js';
import { finalizeSuccessfulPayment } from '../services/paymentService.js';
import { generateInvoicePdf, generateReportPdfBuffer } from '../services/pdfService.js';
import { sanitizePhone, sanitizeText } from '../services/sanitize.js';
import type { DatabaseSchema, DeletedRecord } from '../types/domain.js';

export const adminRouter = Router();

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const folder = typeof req.query.folder === 'string' && /^[a-z-]+$/.test(req.query.folder)
      ? req.query.folder
      : 'media';
    const dest = path.join(UPLOADS_DIR, folder);
    if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
    cb(null, dest);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.png', '.jpg', '.jpeg', '.webp', '.pdf'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowed.includes(ext)) {
      cb(new Error('Only PNG, JPG, WEBP, or PDF files are allowed'));
      return;
    }
    cb(null, true);
  },
});

function softDelete(
  db: DatabaseSchema,
  entityType: DeletedRecord['entityType'],
  originalId: string,
  label: string,
  payload: unknown,
  actorName: string
) {
  db.deletedRecords.unshift({
    id: `del-${crypto.randomUUID().slice(0, 8)}`,
    entityType,
    originalId,
    label,
    payload: payload as Record<string, unknown>,
    deletedBy: actorName,
    deletedAt: new Date().toISOString(),
  });
}

// 1. Admin Login
adminRouter.post('/login', (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(4),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required' });
    return;
  }

  const db = readDb();
  const user = db.adminUsers.find(
    (u) => u.email.toLowerCase() === parsed.data.email.trim().toLowerCase() && u.isActive
  );

  if (!user || !bcrypt.compareSync(parsed.data.password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  updateDb((draft) => {
    const target = draft.adminUsers.find((u) => u.id === user.id);
    if (target) target.lastLoginAt = new Date().toISOString();
    logActivity(draft, {
      actorId: user.id,
      actorName: user.fullName,
      action: 'LOGIN',
      entityType: 'AUTH',
      summary: `${user.fullName} logged into Admin CRM`,
    });
  });

  const token = signAdminToken({
    userId: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
  });

  res.json({
    token,
    user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role },
  });
});

adminRouter.use(requireAdmin);

adminRouter.get('/me', (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

// 2. Upload Image or PDF Brochure
adminRouter.post('/upload', upload.single('file'), (req: AuthenticatedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No file uploaded' });
    return;
  }
  const folder = typeof req.query.folder === 'string' && /^[a-z-]+$/.test(req.query.folder)
    ? req.query.folder
    : 'media';
  const url = `/uploads/${folder}/${req.file.filename}`;
  res.status(201).json({ url, filename: req.file.originalname, size: req.file.size });
});

// 3. Executive Dashboard KPIs
adminRouter.get('/dashboard', (_req, res) => {
  const db = readDb();
  const today = todayIsoDate();
  const todayStats = db.dailyAnalytics.find((d) => d.statDate === today) || {
    statDate: today,
    visitCount: 0,
    uniqueVisitors: [],
    orderCount: 0,
    paidOrderCount: 0,
    grossRevenue: 0,
    totalExpenses: 0,
  };

  const orderRevenue = db.orders
    .filter((o) => o.paymentStatus === 'PAID')
    .reduce((sum, o) => sum + o.totalAmount, 0);
  const projectRevenue = db.crmProjects.reduce((sum, p) => sum + (p.totalRevenue || 0), 0);
  const totalRevenue = orderRevenue + projectRevenue;

  const approvedExpenses = db.employeeExpenses
    .filter((e) => e.approvalStatus === 'APPROVED')
    .reduce((sum, e) => sum + e.amount, 0);
  const totalSalariesPaid = db.employeeSalaryPayments.reduce((sum, s) => sum + s.netPaid, 0);
  const projectMaterialsCost = db.crmProjects.reduce((sum, p) => sum + (p.totalExpenses || 0), 0);
  const totalExpenses = approvedExpenses + totalSalariesPaid + projectMaterialsCost;

  const series = [...db.dailyAnalytics]
    .sort((a, b) => a.statDate.localeCompare(b.statDate))
    .slice(-14)
    .map((d) => ({
      statDate: d.statDate,
      visitCount: d.visitCount,
      uniqueVisitors: d.uniqueVisitors.length,
      orderCount: d.orderCount,
      paidOrderCount: d.paidOrderCount,
      grossRevenue: d.grossRevenue,
      totalExpenses: d.totalExpenses,
    }));

  res.json({
    today: {
      date: today,
      visitCount: todayStats.visitCount,
      uniqueVisitors: todayStats.uniqueVisitors.length,
      orderCount: todayStats.orderCount,
      paidOrderCount: todayStats.paidOrderCount,
      revenue: todayStats.grossRevenue,
      expenses: todayStats.totalExpenses,
    },
    totals: {
      customers: db.customers.length,
      orders: db.orders.length,
      paidOrders: db.orders.filter((o) => o.paymentStatus === 'PAID').length,
      totalRevenue,
      totalExpenses,
      netCashflow: totalRevenue - totalExpenses,
      products: db.products.length,
      employees: db.employees.filter((e) => e.isActive).length,
      projects: db.crmProjects.length,
      deletedCount: db.deletedRecords.length,
    },
    alerts: {
      unreadNotifications: db.notifications.filter((n) => !n.isRead).length,
      pendingReviews: db.reviews.filter((r) => r.status === 'PENDING').length,
      pendingExpenses: db.employeeExpenses.filter((e) => e.approvalStatus === 'PENDING').length,
      newEnquiries: db.enquiries.filter((e) => e.status === 'NEW').length,
    },
    series,
    recentOrders: db.orders.slice(0, 8),
    recentActivity: db.activityLogs.slice(0, 12),
  });
});

// 4. Site Assets DB Management
adminRouter.get('/assets', (_req, res) => {
  res.json(readDb().siteAssets);
});

adminRouter.put('/assets/:id', (req: AuthenticatedRequest, res) => {
  const updated = updateDb((db) => {
    const asset = db.siteAssets.find((a) => a.id === req.params.id);
    if (!asset) return null;
    if (req.body?.assetUrl) asset.assetUrl = String(req.body.assetUrl);
    if (req.body?.title) asset.title = sanitizeText(String(req.body.title));
    asset.updatedAt = new Date().toISOString();
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'UPDATE',
      entityType: 'SITE_ASSET',
      entityId: asset.id,
      summary: `Updated site asset ${asset.assetKey}`,
    });
    return asset;
  });
  if (!updated) {
    res.status(404).json({ error: 'Asset not found' });
    return;
  }
  res.json(updated);
});

// 5. Orders & Offline Settlement
adminRouter.get('/orders', (_req, res) => {
  res.json(readDb().orders);
});

adminRouter.post('/orders', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    customerName: z.string().min(2),
    customerPhone: z.string().regex(/^[6-9]\d{9}$/, 'Valid 10-digit mobile required'),
    shippingState: z.string().min(2),
    shippingDistrict: z.string().min(2),
    shippingAddress: z.string().min(4),
    productId: z.string().min(1),
    quantity: z.number().positive(),
  });
  const parsed = schema.safeParse({
    ...req.body,
    customerName: sanitizeText(String(req.body?.customerName || '')),
    customerPhone: sanitizePhone(String(req.body?.customerPhone || '')),
    shippingAddress: sanitizeText(String(req.body?.shippingAddress || '')),
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order details' });
    return;
  }

  const order = updateDb((db) => {
    const prod = db.products.find((p) => p.id === parsed.data.productId);
    if (!prod) throw new Error('Product not found');
    const nowIso = new Date().toISOString();
    let customer = db.customers.find((c) => c.phone === parsed.data.customerPhone);
    if (!customer) {
      customer = {
        id: `cust-${crypto.randomUUID().slice(0, 8)}`,
        name: parsed.data.customerName,
        phone: parsed.data.customerPhone,
        address: parsed.data.shippingAddress,
        district: parsed.data.shippingDistrict,
        state: parsed.data.shippingState,
        totalOrders: 0,
        totalSpent: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.customers.unshift(customer);
    }

    db.counters.orderSeq += 1;
    const orderNumber = `ORD-${new Date().getFullYear()}-${String(db.counters.orderSeq).padStart(4, '0')}`;
    const lineTotal = Math.round(prod.unitPrice * parsed.data.quantity * 100) / 100;
    const created = {
      id: `ord-${crypto.randomUUID().slice(0, 8)}`,
      orderNumber,
      customerId: customer.id,
      customerName: customer.name,
      customerPhone: customer.phone,
      items: [
        {
          id: `oi-${crypto.randomUUID().slice(0, 8)}`,
          productId: prod.id,
          productTitle: prod.title,
          unitType: prod.unitType,
          quantity: parsed.data.quantity,
          unitPrice: prod.unitPrice,
          lineTotal,
        },
      ],
      subtotal: lineTotal,
      discountAmount: 0,
      shippingAmount: 0,
      taxAmount: 0,
      totalAmount: lineTotal,
      shippingState: parsed.data.shippingState,
      shippingDistrict: parsed.data.shippingDistrict,
      shippingAddress: parsed.data.shippingAddress,
      orderStatus: 'CONFIRMED' as const,
      paymentStatus: 'UNPAID' as const,
      accessToken: crypto.randomBytes(16).toString('hex'),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.orders.unshift(created);
    getOrCreateDailyAnalytics(db, todayIsoDate()).orderCount += 1;
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'ORDER',
      entityId: created.id,
      summary: `Created manual CRM order ${orderNumber} for ${customer.name}`,
    });
    return created;
  });

  res.status(201).json(order);
});

adminRouter.patch('/orders/:id/status', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    orderStatus: z.enum(['PENDING_PAYMENT', 'CONFIRMED', 'IN_PRODUCTION', 'DISPATCHED', 'DELIVERED', 'CANCELLED']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order status' });
    return;
  }

  const updated = updateDb((db) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) return null;
    const prev = order.orderStatus;
    order.orderStatus = parsed.data.orderStatus;
    order.updatedAt = new Date().toISOString();
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'STATUS_CHANGE',
      entityType: 'ORDER',
      entityId: order.id,
      summary: `Order ${order.orderNumber}: ${prev} -> ${order.orderStatus}`,
    });
    return order;
  });

  if (!updated) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json(updated);
});

adminRouter.post('/orders/:id/mark-paid', requireRole('SUPER_ADMIN', 'MANAGER'), async (req: AuthenticatedRequest, res) => {
  const db = readDb();
  const order = db.orders.find((o) => o.id === req.params.id);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (order.paymentStatus === 'PAID') {
    res.status(400).json({ error: 'Order is already marked as PAID' });
    return;
  }

  const gateway = req.body?.gateway === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : req.body?.gateway === 'UPI_DIRECT' ? 'UPI_DIRECT' : 'CASH';
  const refId = typeof req.body?.reference === 'string' && req.body.reference.trim()
    ? sanitizeText(req.body.reference)
    : `manual_${crypto.randomBytes(4).toString('hex')}`;

  const result = await finalizeSuccessfulPayment({
    orderId: order.id,
    gatewayOrderId: `manual_${order.orderNumber}`,
    gatewayPaymentId: refId,
    method: gateway.toLowerCase(),
    gateway,
    actorName: req.user?.fullName || 'Admin',
  });

  res.json(result);
});

// 6. Customers Directory (Never send passwordHash/otpHash)
adminRouter.get('/customers', (_req, res) => {
  const list = readDb().customers.map(({ passwordHash: _p, otpHash: _o, ...safe }) => safe);
  res.json(list);
});

// 7. Products CRUD (Soft-delete enabled)
adminRouter.get('/products', (_req, res) => {
  res.json(readDb().products.sort((a, b) => a.sortOrder - b.sortOrder));
});

const productInputSchema = z.object({
  title: z.string().min(2),
  category: z.string().min(2),
  categoryLabel: z.string().min(2),
  menuTag: z.string().optional(),
  grade: z.string().optional(),
  specBadge: z.string().optional(),
  unitPrice: z.number().nonnegative(),
  factoryMakingPrice: z.number().nonnegative().optional(),
  unitType: z.string().min(1),
  gstPercent: z.number().min(0).max(28).optional(),
  image: z.string().min(1),
  fallbackImage: z.string().optional(),
  galleryImages: z.array(z.string()).optional(),
  subtitle: z.string().optional(),
  desc: z.string().min(5),
  stockStatus: z.enum(['IN_STOCK', 'MADE_TO_ORDER', 'OUT_OF_STOCK']).optional(),
  isActive: z.boolean().optional(),
});

adminRouter.post('/products', (req: AuthenticatedRequest, res) => {
  const parsed = productInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid product payload' });
    return;
  }

  const created = updateDb((db) => {
    const slugBase = parsed.data.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const id = `${slugBase}-${crypto.randomBytes(2).toString('hex')}`;
    const product = {
      id,
      slug: id,
      title: sanitizeText(parsed.data.title),
      category: parsed.data.category,
      categoryLabel: parsed.data.categoryLabel,
      menuTag: parsed.data.menuTag || 'Factory Direct',
      grade: parsed.data.grade || 'M25 / M30 RCC',
      specBadge: parsed.data.specBadge || 'Certified Quality',
      quoteType: 'Direct Order & Quote',
      unitPrice: parsed.data.unitPrice,
      factoryMakingPrice: parsed.data.factoryMakingPrice ?? 35,
      unitType: parsed.data.unitType,
      gstPercent: parsed.data.gstPercent ?? 18,
      image: parsed.data.image,
      fallbackImage: parsed.data.fallbackImage || parsed.data.image,
      galleryImages: parsed.data.galleryImages?.length ? parsed.data.galleryImages : [parsed.data.image],
      subtitle: parsed.data.subtitle || '',
      desc: sanitizeText(parsed.data.desc),
      specs: [],
      features: [],
      highlightSpecs: [],
      stockStatus: parsed.data.stockStatus || 'IN_STOCK',
      isActive: parsed.data.isActive ?? true,
      sortOrder: db.products.length + 1,
      updatedAt: new Date().toISOString(),
    };
    db.products.push(product);
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'PRODUCT',
      entityId: product.id,
      summary: `Added new product: ${product.title} (₹${product.unitPrice}/${product.unitType})`,
    });
    return product;
  });

  res.status(201).json(created);
});

adminRouter.put('/products/:id', (req: AuthenticatedRequest, res) => {
  const updated = updateDb((db) => {
    const prod = db.products.find((p) => p.id === req.params.id);
    if (!prod) return null;
    Object.assign(prod, req.body, { id: prod.id, updatedAt: new Date().toISOString() });
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'UPDATE',
      entityType: 'PRODUCT',
      entityId: prod.id,
      summary: `Updated product: ${prod.title} (₹${prod.unitPrice}/${prod.unitType})`,
    });
    return prod;
  });
  if (!updated) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  res.json(updated);
});

adminRouter.delete('/products/:id', requireRole('SUPER_ADMIN', 'MANAGER'), (req: AuthenticatedRequest, res) => {
  const removed = updateDb((db) => {
    const idx = db.products.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return null;
    const [deleted] = db.products.splice(idx, 1);
    softDelete(db, 'PRODUCT', deleted.id, deleted.title, deleted, req.user?.fullName || 'Admin');
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'SOFT_DELETE',
      entityType: 'PRODUCT',
      entityId: deleted.id,
      summary: `Moved product to Recovery Bin: ${deleted.title}`,
    });
    return deleted;
  });
  if (!removed) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  res.json({ deleted: true, recoverable: true });
});

// 8. Hero Sliding Images CMS
adminRouter.get('/slides', (_req, res) => {
  res.json(readDb().heroSlides.sort((a, b) => a.sortOrder - b.sortOrder));
});

adminRouter.post('/slides', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    title: z.string().min(1),
    imageUrl: z.string().min(1),
    altText: z.string().optional(),
    sortOrder: z.number().int().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Slide title and imageUrl are required' });
    return;
  }

  const slide = updateDb((db) => {
    const item = {
      id: `slide-${crypto.randomUUID().slice(0, 8)}`,
      title: sanitizeText(parsed.data.title),
      imageUrl: parsed.data.imageUrl,
      altText: sanitizeText(parsed.data.altText || parsed.data.title),
      sortOrder: parsed.data.sortOrder ?? db.heroSlides.length + 1,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    db.heroSlides.push(item);
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'HERO_SLIDE',
      entityId: item.id,
      summary: `Added sliding banner image: ${item.title}`,
    });
    return item;
  });
  res.status(201).json(slide);
});

adminRouter.patch('/slides/:id', (req, res) => {
  const slide = updateDb((db) => {
    const target = db.heroSlides.find((s) => s.id === req.params.id);
    if (!target) return null;
    Object.assign(target, req.body, { id: target.id });
    return target;
  });
  if (!slide) {
    res.status(404).json({ error: 'Slide not found' });
    return;
  }
  res.json(slide);
});

adminRouter.delete('/slides/:id', (req: AuthenticatedRequest, res) => {
  const ok = updateDb((db) => {
    const idx = db.heroSlides.findIndex((s) => s.id === req.params.id);
    if (idx === -1) return false;
    const [deleted] = db.heroSlides.splice(idx, 1);
    softDelete(db, 'HERO_SLIDE', deleted.id, deleted.title, deleted, req.user?.fullName || 'Admin');
    return true;
  });
  res.json({ deleted: ok });
});

// 9. CRM Projects (Assigned Employees, Materials Count, Days Working, Total Expenses, Total Revenue)
adminRouter.get('/crm-projects', (_req, res) => {
  const db = readDb();
  const enriched = db.crmProjects.map((proj) => {
    const assignedEmployees = db.employees.filter((e) => proj.assignedEmployeeIds.includes(e.id));
    const linkedExpenses = db.employeeExpenses.filter(
      (e) => e.projectId === proj.id && e.approvalStatus === 'APPROVED'
    );
    const linkedExpenseSum = linkedExpenses.reduce((s, e) => s + e.amount, 0);
    const materialCostSum = proj.materialsUsed.reduce((s, m) => s + (m.cost || 0), 0);
    const totalExpenses = Math.max(proj.totalExpenses || 0, materialCostSum + linkedExpenseSum);
    const totalMaterialsCount = proj.materialsUsed.reduce((s, m) => s + (m.quantity || 0), 0);
    const netProfit = (proj.totalRevenue || 0) - totalExpenses;

    return {
      ...proj,
      assignedEmployees,
      daysOfWorking: proj.workDates.length,
      totalMaterialsCount,
      materialCostSum,
      linkedExpenseSum,
      computedTotalExpenses: totalExpenses,
      netProfit,
    };
  });
  res.json(enriched);
});

const crmProjectSchema = z.object({
  title: z.string().min(2),
  location: z.string().min(2),
  clientName: z.string().optional(),
  category: z.string().optional(),
  status: z.enum(['ONGOING', 'COMPLETED']).optional(),
  startDate: z.string().min(4),
  endDate: z.string().optional(),
  workDates: z.array(z.string()).optional(),
  assignedEmployeeIds: z.array(z.string()).optional(),
  materialsUsed: z
    .array(z.object({ name: z.string(), quantity: z.number().nonnegative(), unit: z.string(), cost: z.number().nonnegative() }))
    .optional(),
  totalExpenses: z.number().nonnegative().optional(),
  totalRevenue: z.number().nonnegative().optional(),
  runningFeet: z.number().nonnegative().optional(),
  description: z.string().optional(),
  completionImages: z.array(z.string()).optional(),
});

adminRouter.post('/crm-projects', (req: AuthenticatedRequest, res) => {
  const parsed = crmProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project data' });
    return;
  }

  const created = updateDb((db) => {
    const nowIso = new Date().toISOString();
    const materials = parsed.data.materialsUsed || [];
    const matCost = materials.reduce((s, m) => s + m.cost, 0);
    const item = {
      id: `crmproj-${crypto.randomUUID().slice(0, 8)}`,
      title: sanitizeText(parsed.data.title),
      location: sanitizeText(parsed.data.location),
      clientName: parsed.data.clientName ? sanitizeText(parsed.data.clientName) : '',
      category: parsed.data.category || 'Compound Wall',
      status: parsed.data.status || 'ONGOING',
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate || undefined,
      workDates: parsed.data.workDates?.length ? parsed.data.workDates : [parsed.data.startDate],
      assignedEmployeeIds: parsed.data.assignedEmployeeIds || [],
      materialsUsed: materials,
      totalExpenses: parsed.data.totalExpenses ?? matCost,
      totalRevenue: parsed.data.totalRevenue ?? 0,
      runningFeet: parsed.data.runningFeet ?? 0,
      description: parsed.data.description ? sanitizeText(parsed.data.description) : '',
      completionImages: parsed.data.completionImages || [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.crmProjects.unshift(item);

    if (item.totalRevenue > 0) {
      const analytics = getOrCreateDailyAnalytics(db, item.startDate);
      analytics.grossRevenue = Math.round((analytics.grossRevenue + item.totalRevenue) * 100) / 100;
    }

    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'CRM_PROJECT',
      entityId: item.id,
      summary: `Created project ${item.title} (${item.location})`,
    });
    return item;
  });

  res.status(201).json(created);
});

adminRouter.put('/crm-projects/:id', (req: AuthenticatedRequest, res) => {
  const updated = updateDb((db) => {
    const proj = db.crmProjects.find((p) => p.id === req.params.id);
    if (!proj) return null;
    Object.assign(proj, req.body, { id: proj.id, updatedAt: new Date().toISOString() });
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'UPDATE',
      entityType: 'CRM_PROJECT',
      entityId: proj.id,
      summary: `Updated project ${proj.title} (Status: ${proj.status})`,
    });
    return proj;
  });
  if (!updated) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  res.json(updated);
});

adminRouter.delete('/crm-projects/:id', (req: AuthenticatedRequest, res) => {
  const ok = updateDb((db) => {
    const idx = db.crmProjects.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return false;
    const [deleted] = db.crmProjects.splice(idx, 1);
    softDelete(db, 'CRM_PROJECT', deleted.id, deleted.title, deleted, req.user?.fullName || 'Admin');
    return true;
  });
  res.json({ deleted: ok });
});

// 10. Public Gallery Project Images
adminRouter.get('/projects', (_req, res) => {
  res.json(readDb().projectImages.sort((a, b) => a.sortOrder - b.sortOrder));
});

adminRouter.post('/projects', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    title: z.string().min(2),
    location: z.string().min(2),
    category: z.string().optional(),
    imageUrl: z.string().min(1),
    stageLabel: z.enum(['IN_PROGRESS', 'COMPLETED', 'BEFORE_AFTER']).optional(),
    caption: z.string().optional(),
    completionDate: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Title, location, and imageUrl are required' });
    return;
  }

  const created = updateDb((db) => {
    const item = {
      id: `proj-${crypto.randomUUID().slice(0, 8)}`,
      title: sanitizeText(parsed.data.title),
      location: sanitizeText(parsed.data.location),
      category: parsed.data.category || 'Compound Wall',
      imageUrl: parsed.data.imageUrl,
      stageLabel: parsed.data.stageLabel || 'COMPLETED',
      caption: sanitizeText(parsed.data.caption || parsed.data.title),
      completionDate: parsed.data.completionDate || todayIsoDate(),
      sortOrder: db.projectImages.length + 1,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    db.projectImages.unshift(item);
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'PROJECT_IMAGE',
      entityId: item.id,
      summary: `Uploaded project ${item.stageLabel} photo: ${item.title} (${item.location})`,
    });
    return item;
  });
  res.status(201).json(created);
});

adminRouter.delete('/projects/:id', (req: AuthenticatedRequest, res) => {
  const ok = updateDb((db) => {
    const idx = db.projectImages.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return false;
    const [deleted] = db.projectImages.splice(idx, 1);
    softDelete(db, 'PROJECT_IMAGE', deleted.id, deleted.title, deleted, req.user?.fullName || 'Admin');
    return true;
  });
  res.json({ deleted: ok });
});

// 11. Customer Reviews Moderation
adminRouter.get('/reviews', (_req, res) => {
  res.json(readDb().reviews);
});

adminRouter.patch('/reviews/:id', (req: AuthenticatedRequest, res) => {
  const schema = z.object({ status: z.enum(['PENDING', 'APPROVED', 'HIDDEN']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }
  const updated = updateDb((db) => {
    const rev = db.reviews.find((r) => r.id === req.params.id);
    if (!rev) return null;
    rev.status = parsed.data.status;
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'UPDATE',
      entityType: 'REVIEW',
      entityId: rev.id,
      summary: `Marked review by ${rev.name} as ${rev.status}`,
    });
    return rev;
  });
  if (!updated) {
    res.status(404).json({ error: 'Review not found' });
    return;
  }
  res.json(updated);
});

adminRouter.delete('/reviews/:id', (req: AuthenticatedRequest, res) => {
  const ok = updateDb((db) => {
    const idx = db.reviews.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return false;
    const [deleted] = db.reviews.splice(idx, 1);
    softDelete(db, 'REVIEW', deleted.id, `${deleted.name} (${deleted.location})`, deleted, req.user?.fullName || 'Admin');
    return true;
  });
  res.json({ deleted: ok });
});

// 12. Offers & Promo Codes
adminRouter.get('/offers', (_req, res) => {
  res.json(readDb().offers);
});

adminRouter.post('/offers', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    code: z.string().min(3),
    title: z.string().min(2),
    bannerText: z.string().optional(),
    discountType: z.enum(['PERCENT', 'FLAT']),
    discountValue: z.number().positive(),
    minOrderAmount: z.number().nonnegative().optional(),
    maxDiscountAmount: z.number().positive().optional(),
    showInBanner: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid offer' });
    return;
  }

  const offer = updateDb((db) => {
    const code = sanitizeText(parsed.data.code).toUpperCase();
    if (db.offers.some((o) => o.code.toUpperCase() === code)) {
      throw new Error(`Offer code ${code} already exists`);
    }
    const item = {
      id: `offer-${crypto.randomUUID().slice(0, 8)}`,
      code,
      title: sanitizeText(parsed.data.title),
      bannerText: sanitizeText(parsed.data.bannerText || `${parsed.data.title} — Use code ${code}!`),
      discountType: parsed.data.discountType,
      discountValue: parsed.data.discountValue,
      minOrderAmount: parsed.data.minOrderAmount ?? 0,
      maxDiscountAmount: parsed.data.maxDiscountAmount,
      validFrom: new Date().toISOString(),
      isActive: true,
      showInBanner: parsed.data.showInBanner ?? true,
      createdAt: new Date().toISOString(),
    };
    db.offers.unshift(item);
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'OFFER',
      entityId: item.id,
      summary: `Created offer ${item.code}`,
    });
    return item;
  });
  res.status(201).json(offer);
});

adminRouter.patch('/offers/:id', (req, res) => {
  const item = updateDb((db) => {
    const target = db.offers.find((o) => o.id === req.params.id);
    if (!target) return null;
    Object.assign(target, req.body, { id: target.id });
    return target;
  });
  if (!item) {
    res.status(404).json({ error: 'Offer not found' });
    return;
  }
  res.json(item);
});

adminRouter.delete('/offers/:id', (req: AuthenticatedRequest, res) => {
  const ok = updateDb((db) => {
    const idx = db.offers.findIndex((o) => o.id === req.params.id);
    if (idx === -1) return false;
    const [deleted] = db.offers.splice(idx, 1);
    softDelete(db, 'OFFER', deleted.id, `${deleted.code} - ${deleted.title}`, deleted, req.user?.fullName || 'Admin');
    return true;
  });
  res.json({ deleted: ok });
});

// 13. State Shipping Rules
adminRouter.get('/shipping', (_req, res) => {
  res.json(readDb().shippingRules);
});

adminRouter.post('/shipping', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    stateName: z.string().min(2),
    districtName: z.string().min(2),
    baseCharge: z.number().nonnegative(),
    perUnitCharge: z.number().nonnegative().optional(),
    freeAboveAmount: z.number().nonnegative().optional(),
    estimatedDays: z.string().min(2),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid shipping rule' });
    return;
  }

  const rule = updateDb((db) => {
    const item = {
      id: `ship-${crypto.randomUUID().slice(0, 8)}`,
      stateName: sanitizeText(parsed.data.stateName),
      districtName: sanitizeText(parsed.data.districtName),
      baseCharge: parsed.data.baseCharge,
      perUnitCharge: parsed.data.perUnitCharge ?? 0,
      freeAboveAmount: parsed.data.freeAboveAmount ?? 0,
      estimatedDays: sanitizeText(parsed.data.estimatedDays),
      isServiceable: true,
    };
    db.shippingRules.push(item);
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'SHIPPING_RULE',
      entityId: item.id,
      summary: `Added shipping rule for ${item.districtName}, ${item.stateName}`,
    });
    return item;
  });
  res.status(201).json(rule);
});

adminRouter.delete('/shipping/:id', (req: AuthenticatedRequest, res) => {
  const ok = updateDb((db) => {
    const idx = db.shippingRules.findIndex((s) => s.id === req.params.id);
    if (idx === -1) return false;
    const [deleted] = db.shippingRules.splice(idx, 1);
    softDelete(db, 'SHIPPING_RULE', deleted.id, `${deleted.districtName}, ${deleted.stateName}`, deleted, req.user?.fullName || 'Admin');
    return true;
  });
  res.json({ deleted: ok });
});

// 14. Brochures & Enquiries
adminRouter.get('/brochures', (_req, res) => {
  const db = readDb();
  res.json({ brochures: db.brochures, leads: db.brochureLeads });
});

adminRouter.post('/brochures', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    title: z.string().min(2),
    version: z.string().min(1),
    fileUrl: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Title, version, and fileUrl required' });
    return;
  }

  const created = updateDb((db) => {
    db.brochures.forEach((b) => {
      b.isActive = false;
    });
    const item = {
      id: `broch-${crypto.randomUUID().slice(0, 8)}`,
      title: sanitizeText(parsed.data.title),
      version: sanitizeText(parsed.data.version),
      fileUrl: parsed.data.fileUrl,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    db.brochures.unshift(item);
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'BROCHURE',
      entityId: item.id,
      summary: `Published brochure ${item.title} (v${item.version})`,
    });
    return item;
  });
  res.status(201).json(created);
});

adminRouter.get('/enquiries', (_req, res) => {
  res.json(readDb().enquiries);
});

adminRouter.patch('/enquiries/:id', (req, res) => {
  const item = updateDb((db) => {
    const target = db.enquiries.find((e) => e.id === req.params.id);
    if (!target) return null;
    if (req.body.status) target.status = req.body.status;
    return target;
  });
  if (!item) {
    res.status(404).json({ error: 'Enquiry not found' });
    return;
  }
  res.json(item);
});

// 15. Company Employees, Work Dates, Expenses & Salary Calculation (GPay / Cash)
adminRouter.get('/employees', (_req, res) => {
  res.json(readDb().employees);
});

adminRouter.get('/employees/summary', (_req, res) => {
  const db = readDb();
  const today = todayIsoDate();
  const summaries = db.employees.map((emp) => {
    const workLogs = db.employeeWorkLogs.filter((w) => w.employeeId === emp.id);
    const expenses = db.employeeExpenses.filter((e) => e.employeeId === emp.id);
    const salaryPayments = db.employeeSalaryPayments.filter((p) => p.employeeId === emp.id);

    const factoryLogs = workLogs.filter((w) => w.workType === 'FACTORY');
    const fieldLogs = workLogs.filter((w) => w.workType !== 'FACTORY');

    const fieldDays = fieldLogs.reduce((sum, w) => {
      if (w.attendanceStatus === 'PRESENT') return sum + 1;
      if (w.attendanceStatus === 'HALF_DAY') return sum + 0.5;
      return sum;
    }, 0);
    const factoryDays = new Set(factoryLogs.map((w) => w.workDate)).size;
    const daysWorked = fieldDays + factoryDays;
    const totalHours = workLogs.reduce((sum, w) => sum + w.hoursWorked, 0);

    const factoryEarnings = Math.round(
      factoryLogs.reduce((sum, w) => sum + (w.dailySalaryEarned || 0), 0)
    );
    const fieldEarnings = Math.round(
      fieldLogs.reduce((sum, w) => {
        if (w.dailySalaryEarned > 0) return sum + w.dailySalaryEarned;
        if (w.attendanceStatus === 'PRESENT') return sum + emp.dailyWage;
        if (w.attendanceStatus === 'HALF_DAY') return sum + emp.dailyWage * 0.5;
        return sum;
      }, 0)
    );
    const earnedWage = factoryEarnings + fieldEarnings;

    const approvedExpenses = expenses
      .filter((e) => e.approvalStatus === 'APPROVED')
      .reduce((sum, e) => sum + e.amount, 0);
    const totalPaid = salaryPayments.reduce((sum, s) => sum + s.netPaid, 0);
    const gpayPaid = salaryPayments.filter((s) => s.paymentMethod === 'GPAY').reduce((s, p) => s + p.netPaid, 0);
    const cashPaid = salaryPayments.filter((s) => s.paymentMethod === 'CASH').reduce((s, p) => s + p.netPaid, 0);
    const balanceDue = Math.round(earnedWage + approvedExpenses - totalPaid);

    const todayLogs = workLogs.filter((w) => w.workDate === today);
    const todayEarned = Math.round(todayLogs.reduce((s, w) => s + (w.dailySalaryEarned || 0), 0));

    return {
      ...emp,
      daysWorked,
      factoryDays,
      fieldDays,
      totalHours,
      factoryEarnings,
      fieldEarnings,
      earnedWage,
      approvedExpenses,
      totalPaid,
      gpayPaid,
      cashPaid,
      balanceDue,
      todayEarned,
      todayLogs,
      workLogs,
      expenses,
      salaryPayments,
    };
  });
  res.json(summaries);
});

adminRouter.post('/employees', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    fullName: z.string().min(2),
    phone: z.string().min(8),
    role: z.string().min(2),
    dailyWage: z.number().nonnegative(),
    gpayNumber: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid employee details' });
    return;
  }

  const created = updateDb((db) => {
    const emp = {
      id: `emp-${crypto.randomUUID().slice(0, 8)}`,
      fullName: sanitizeText(parsed.data.fullName),
      phone: sanitizePhone(parsed.data.phone),
      role: sanitizeText(parsed.data.role),
      dailyWage: parsed.data.dailyWage,
      gpayNumber: parsed.data.gpayNumber ? sanitizePhone(parsed.data.gpayNumber) : sanitizePhone(parsed.data.phone),
      joinedDate: todayIsoDate(),
      isActive: true,
    };
    db.employees.push(emp);
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'EMPLOYEE',
      entityId: emp.id,
      summary: `Added employee ${emp.fullName} (${emp.role}, ₹${emp.dailyWage}/day)`,
    });
    return emp;
  });
  res.status(201).json(created);
});

adminRouter.put('/employees/:id', (req: AuthenticatedRequest, res) => {
  const updated = updateDb((db) => {
    const emp = db.employees.find((e) => e.id === req.params.id);
    if (!emp) return null;
    if (req.body?.fullName) emp.fullName = sanitizeText(String(req.body.fullName));
    if (req.body?.phone) emp.phone = sanitizePhone(String(req.body.phone));
    if (req.body?.role) emp.role = sanitizeText(String(req.body.role));
    if (req.body?.dailyWage !== undefined) emp.dailyWage = Number(req.body.dailyWage);
    if (req.body?.gpayNumber !== undefined) emp.gpayNumber = sanitizePhone(String(req.body.gpayNumber));
    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'UPDATE',
      entityType: 'EMPLOYEE',
      entityId: emp.id,
      summary: `Updated employee ${emp.fullName} (Field Rate: ₹${emp.dailyWage}/day)`,
    });
    return emp;
  });
  if (!updated) {
    res.status(404).json({ error: 'Employee not found' });
    return;
  }
  res.json(updated);
});

adminRouter.delete('/employees/:id', (req: AuthenticatedRequest, res) => {
  const ok = updateDb((db) => {
    const idx = db.employees.findIndex((e) => e.id === req.params.id);
    if (idx === -1) return false;
    const [deleted] = db.employees.splice(idx, 1);
    softDelete(db, 'EMPLOYEE', deleted.id, deleted.fullName, deleted, req.user?.fullName || 'Admin');
    return true;
  });
  res.json({ deleted: ok });
});

adminRouter.get('/employee-work', (_req, res) => {
  res.json(readDb().employeeWorkLogs);
});

adminRouter.post('/employee-work', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    employeeId: z.string().min(1),
    projectId: z.string().optional(),
    workDate: z.string().optional(),
    workType: z.enum(['FACTORY', 'FIELD']).default('FIELD'),
    productId: z.string().optional(),
    quantityMade: z.number().nonnegative().optional(),
    unitMakingPrice: z.number().nonnegative().optional(),
    taskDescription: z.string().optional(),
    hoursWorked: z.number().positive(),
    attendanceStatus: z.enum(['PRESENT', 'HALF_DAY', 'ABSENT']).default('PRESENT'),
    siteLocation: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid work log' });
    return;
  }

  try {
    const log = updateDb((db) => {
      const emp = db.employees.find((e) => e.id === parsed.data.employeeId);
      if (!emp) throw new Error('Employee not found');
      const workDate = parsed.data.workDate || todayIsoDate();
      const workType = parsed.data.workType || 'FIELD';

      let productTitle = '';
      let quantityMade = 0;
      let unitMakingPrice = 0;
      let dailySalaryEarned = 0;
      let taskDesc = parsed.data.taskDescription ? sanitizeText(parsed.data.taskDescription) : '';
      let siteLoc = parsed.data.siteLocation ? sanitizeText(parsed.data.siteLocation) : '';

      if (workType === 'FACTORY') {
        const prod = db.products.find((p) => p.id === parsed.data.productId);
        if (!prod) throw new Error('Please select a valid product made in the factory');
        quantityMade = Number(parsed.data.quantityMade || 0);
        if (quantityMade <= 0) throw new Error('Quantity made must be greater than 0 for factory work');
        unitMakingPrice =
          parsed.data.unitMakingPrice !== undefined && parsed.data.unitMakingPrice >= 0
            ? Number(parsed.data.unitMakingPrice)
            : prod.factoryMakingPrice || 0;
        dailySalaryEarned = Math.round(quantityMade * unitMakingPrice * 100) / 100;
        productTitle = prod.title;
        if (!taskDesc) taskDesc = `Made ${quantityMade} ${prod.unitType} of ${prod.title} @ ₹${unitMakingPrice}`;
        if (!siteLoc) siteLoc = 'Tenkasi Factory Yard';
      } else {
        const mult =
          parsed.data.attendanceStatus === 'PRESENT'
            ? 1
            : parsed.data.attendanceStatus === 'HALF_DAY'
              ? 0.5
              : 0;
        dailySalaryEarned = Math.round(emp.dailyWage * mult * 100) / 100;
        if (!taskDesc) taskDesc = `Site installation / field work (${parsed.data.attendanceStatus})`;
        if (!siteLoc) siteLoc = 'Client Site';
      }

      const item = {
        id: `ewl-${crypto.randomUUID().slice(0, 8)}`,
        employeeId: emp.id,
        employeeName: emp.fullName,
        projectId: parsed.data.projectId || undefined,
        workDate,
        workType,
        productId: parsed.data.productId || undefined,
        productTitle: productTitle || undefined,
        quantityMade: workType === 'FACTORY' ? quantityMade : undefined,
        unitMakingPrice: workType === 'FACTORY' ? unitMakingPrice : undefined,
        dailySalaryEarned,
        taskDescription: taskDesc,
        hoursWorked: parsed.data.hoursWorked,
        attendanceStatus: parsed.data.attendanceStatus,
        siteLocation: siteLoc,
        createdAt: new Date().toISOString(),
      };
      db.employeeWorkLogs.unshift(item);

      if (item.projectId) {
        const proj = db.crmProjects.find((p) => p.id === item.projectId);
        if (proj) {
          if (!proj.workDates.includes(workDate)) proj.workDates.push(workDate);
          if (!proj.assignedEmployeeIds.includes(emp.id)) proj.assignedEmployeeIds.push(emp.id);
        }
      }

      logActivity(db, {
        actorId: req.user?.userId,
        actorName: req.user?.fullName || 'Admin',
        action: 'CREATE',
        entityType: 'EMPLOYEE_WORK',
        entityId: item.id,
        summary: `Logged ${workType} work for ${emp.fullName} on ${workDate} (Earned: ₹${dailySalaryEarned})`,
      });
      return item;
    });
    res.status(201).json(log);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not log work' });
  }
});

adminRouter.get('/employee-expenses', (_req, res) => {
  res.json(readDb().employeeExpenses);
});

adminRouter.post('/employee-expenses', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    employeeId: z.string().min(1),
    projectId: z.string().optional(),
    expenseDate: z.string().optional(),
    category: z.enum(['FUEL', 'CRANE_RENT', 'FOOD', 'RAW_MATERIAL', 'REPAIR', 'TRANSPORT', 'OTHER']),
    amount: z.number().positive(),
    description: z.string().min(3),
    receiptUrl: z.string().optional(),
    autoApprove: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid expense payload' });
    return;
  }

  const created = updateDb((db) => {
    const emp = db.employees.find((e) => e.id === parsed.data.employeeId);
    if (!emp) throw new Error('Employee not found');
    const expDate = parsed.data.expenseDate || todayIsoDate();
    const isApproved = parsed.data.autoApprove ?? true;
    const item = {
      id: `exp-${crypto.randomUUID().slice(0, 8)}`,
      employeeId: emp.id,
      employeeName: emp.fullName,
      projectId: parsed.data.projectId || undefined,
      expenseDate: expDate,
      category: parsed.data.category,
      amount: parsed.data.amount,
      description: sanitizeText(parsed.data.description),
      receiptUrl: parsed.data.receiptUrl,
      approvalStatus: isApproved ? ('APPROVED' as const) : ('PENDING' as const),
      createdAt: new Date().toISOString(),
    };
    db.employeeExpenses.unshift(item);

    if (isApproved) {
      const analytics = getOrCreateDailyAnalytics(db, expDate);
      analytics.totalExpenses = Math.round((analytics.totalExpenses + item.amount) * 100) / 100;
    }

    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'CREATE',
      entityType: 'EXPENSE',
      entityId: item.id,
      summary: `Logged ₹${item.amount} ${item.category} expense for ${emp.fullName}`,
    });
    return item;
  });
  res.status(201).json(created);
});

adminRouter.patch('/employee-expenses/:id/approve', requireRole('SUPER_ADMIN', 'MANAGER'), (req: AuthenticatedRequest, res) => {
  const schema = z.object({ approvalStatus: z.enum(['APPROVED', 'REJECTED']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid approval status' });
    return;
  }

  const updated = updateDb((db) => {
    const exp = db.employeeExpenses.find((e) => e.id === req.params.id);
    if (!exp) return null;
    const wasApproved = exp.approvalStatus === 'APPROVED';
    exp.approvalStatus = parsed.data.approvalStatus;
    if (!wasApproved && exp.approvalStatus === 'APPROVED') {
      const analytics = getOrCreateDailyAnalytics(db, exp.expenseDate);
      analytics.totalExpenses = Math.round((analytics.totalExpenses + exp.amount) * 100) / 100;
    } else if (wasApproved && exp.approvalStatus === 'REJECTED') {
      const analytics = getOrCreateDailyAnalytics(db, exp.expenseDate);
      analytics.totalExpenses = Math.max(0, Math.round((analytics.totalExpenses - exp.amount) * 100) / 100);
    }
    return exp;
  });

  if (!updated) {
    res.status(404).json({ error: 'Expense not found' });
    return;
  }
  res.json(updated);
});

adminRouter.delete('/employee-expenses/:id', (req: AuthenticatedRequest, res) => {
  const ok = updateDb((db) => {
    const idx = db.employeeExpenses.findIndex((e) => e.id === req.params.id);
    if (idx === -1) return false;
    const [deleted] = db.employeeExpenses.splice(idx, 1);
    softDelete(db, 'EMPLOYEE_EXPENSE', deleted.id, `${deleted.employeeName} ₹${deleted.amount}`, deleted, req.user?.fullName || 'Admin');
    return true;
  });
  res.json({ deleted: ok });
});

// Employee Salary Payment (GPay / Cash)
adminRouter.post('/employee-salary-payments', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    employeeId: z.string().min(1),
    paymentDate: z.string().optional(),
    daysPaid: z.number().nonnegative(),
    grossWage: z.number().nonnegative(),
    expenseReimbursement: z.number().nonnegative().optional(),
    netPaid: z.number().positive(),
    paymentMethod: z.enum(['GPAY', 'CASH', 'BANK_TRANSFER']),
    referenceNote: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid salary payment payload' });
    return;
  }

  const payment = updateDb((db) => {
    const emp = db.employees.find((e) => e.id === parsed.data.employeeId);
    if (!emp) throw new Error('Employee not found');
    const payDate = parsed.data.paymentDate || todayIsoDate();
    const record = {
      id: `sal-${crypto.randomUUID().slice(0, 8)}`,
      employeeId: emp.id,
      employeeName: emp.fullName,
      paymentDate: payDate,
      daysPaid: parsed.data.daysPaid,
      grossWage: parsed.data.grossWage,
      expenseReimbursement: parsed.data.expenseReimbursement ?? 0,
      netPaid: parsed.data.netPaid,
      paymentMethod: parsed.data.paymentMethod,
      referenceNote: parsed.data.referenceNote ? sanitizeText(parsed.data.referenceNote) : '',
      createdAt: new Date().toISOString(),
    };
    db.employeeSalaryPayments.unshift(record);

    const analytics = getOrCreateDailyAnalytics(db, payDate);
    analytics.totalExpenses = Math.round((analytics.totalExpenses + record.netPaid) * 100) / 100;

    pushNotification(db, {
      title: `Salary Paid: ${emp.fullName}`,
      message: `Paid ₹${record.netPaid.toLocaleString('en-IN')} via ${record.paymentMethod}.`,
      type: 'SALARY',
      referenceId: record.id,
    });

    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'SALARY_PAYMENT',
      entityType: 'EMPLOYEE',
      entityId: emp.id,
      summary: `Paid salary ₹${record.netPaid} to ${emp.fullName} via ${record.paymentMethod}`,
    });
    return record;
  });

  res.status(201).json(payment);
});

// 16. Transactions, Invoices, Notifications & Activity History
adminRouter.get('/transactions', (_req, res) => {
  res.json(readDb().transactions);
});

adminRouter.get('/invoices', (_req, res) => {
  res.json(readDb().invoices);
});

adminRouter.get('/invoices/:invoiceNumber/pdf', async (req, res) => {
  const db = readDb();
  const invoice = db.invoices.find((i) => i.invoiceNumber === req.params.invoiceNumber);
  if (!invoice) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }
  const order = db.orders.find((o) => o.id === invoice.orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const txn = db.transactions.find((t) => t.id === invoice.transactionId);
  const pdfPath = path.join(INVOICES_DIR, `${invoice.invoiceNumber}.pdf`);
  if (!fs.existsSync(pdfPath)) {
    await generateInvoicePdf({ invoice, order, transaction: txn });
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
  fs.createReadStream(pdfPath).pipe(res);
});

adminRouter.get('/notifications', (_req, res) => {
  res.json(readDb().notifications);
});

adminRouter.patch('/notifications/:id/read', (req, res) => {
  updateDb((db) => {
    const n = db.notifications.find((item) => item.id === req.params.id);
    if (n) n.isRead = true;
  });
  res.json({ ok: true });
});

adminRouter.post('/notifications/read-all', (_req, res) => {
  updateDb((db) => {
    db.notifications.forEach((n) => {
      n.isRead = true;
    });
  });
  res.json({ ok: true });
});

adminRouter.get('/activity-logs', (_req, res) => {
  res.json(readDb().activityLogs);
});

// 17. Soft-Delete Recovery Bin & Full JSON Backup / Restore
adminRouter.get('/recovery', (_req, res) => {
  res.json(readDb().deletedRecords);
});

adminRouter.post('/recovery/:id/restore', (req: AuthenticatedRequest, res) => {
  const restored = updateDb((db) => {
    const idx = db.deletedRecords.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return null;
    const [entry] = db.deletedRecords.splice(idx, 1);
    const p = entry.payload as Record<string, unknown>;

    switch (entry.entityType) {
      case 'PRODUCT':
        db.products.push(p as never);
        break;
      case 'HERO_SLIDE':
        db.heroSlides.push(p as never);
        break;
      case 'PROJECT_IMAGE':
        db.projectImages.unshift(p as never);
        break;
      case 'CRM_PROJECT':
        db.crmProjects.unshift(p as never);
        break;
      case 'OFFER':
        db.offers.unshift(p as never);
        break;
      case 'SHIPPING_RULE':
        db.shippingRules.push(p as never);
        break;
      case 'REVIEW':
        db.reviews.unshift(p as never);
        break;
      case 'EMPLOYEE':
        db.employees.push(p as never);
        break;
      case 'EMPLOYEE_EXPENSE':
        db.employeeExpenses.unshift(p as never);
        break;
      case 'ENQUIRY':
        db.enquiries.unshift(p as never);
        break;
    }

    logActivity(db, {
      actorId: req.user?.userId,
      actorName: req.user?.fullName || 'Admin',
      action: 'RESTORE',
      entityType: entry.entityType,
      entityId: entry.originalId,
      summary: `Restored ${entry.entityType}: ${entry.label} from Recovery Bin`,
    });
    return entry;
  });

  if (!restored) {
    res.status(404).json({ error: 'Deleted record not found' });
    return;
  }
  res.json({ restored: true, item: restored });
});

adminRouter.delete('/recovery/:id', (req, res) => {
  const ok = updateDb((db) => {
    const idx = db.deletedRecords.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return false;
    db.deletedRecords.splice(idx, 1);
    return true;
  });
  res.json({ purged: ok });
});

adminRouter.get('/backup/export', (req: AuthenticatedRequest, res) => {
  const db = readDb();
  const safeBackup = {
    exportedAt: new Date().toISOString(),
    exportedBy: req.user?.fullName || 'Admin',
    data: {
      ...db,
      adminUsers: [], // Never export password hashes
    },
  };
  res.setHeader('Content-Type', 'application/json');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="srihrish-crm-backup-${todayIsoDate()}.json"`
  );
  res.send(JSON.stringify(safeBackup, null, 2));
});

adminRouter.post('/backup/restore', requireRole('SUPER_ADMIN'), (req: AuthenticatedRequest, res) => {
  const incoming = req.body?.data as Partial<DatabaseSchema> | undefined;
  if (!incoming || !Array.isArray(incoming.products)) {
    res.status(400).json({ error: 'Invalid CRM backup JSON format' });
    return;
  }

  const current = readDb();
  const merged: DatabaseSchema = {
    ...current,
    ...incoming,
    adminUsers: current.adminUsers, // Preserve active admin logins safely
  };
  logActivity(merged, {
    actorId: req.user?.userId,
    actorName: req.user?.fullName || 'Admin',
    action: 'BACKUP_RESTORE',
    entityType: 'SYSTEM',
    summary: 'Restored CRM data from safety JSON backup',
  });
  writeDb(merged);
  res.json({ restored: true });
});

// 18. Report Generator (CSV or PDF)
adminRouter.get('/reports/export', async (req, res) => {
  const type = String(req.query.type || 'payments');
  const format = String(req.query.format || 'csv');
  const from = typeof req.query.from === 'string' ? req.query.from : '';
  const to = typeof req.query.to === 'string' ? req.query.to : '';
  const db = readDb();

  const inDateRange = (isoDate: string) => {
    const d = isoDate.slice(0, 10);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  };

  let title = 'Payment Transactions Report';
  let headers: string[] = [];
  let rows: string[][] = [];
  let summaryLine = '';

  if (type === 'orders') {
    title = 'Customer Orders & State Shipping Report';
    headers = ['Order No', 'Date', 'Customer', 'State', 'Status', 'Payment', 'Total (INR)'];
    const filtered = db.orders.filter((o) => inDateRange(o.createdAt));
    rows = filtered.map((o) => [
      o.orderNumber,
      o.createdAt.slice(0, 10),
      o.customerName,
      o.shippingState,
      o.orderStatus,
      o.paymentStatus,
      String(o.totalAmount),
    ]);
    const total = filtered.reduce((s, o) => s + o.totalAmount, 0);
    summaryLine = `Total Orders: ${filtered.length} | Gross Value: Rs. ${total.toLocaleString('en-IN')}`;
  } else if (type === 'expenses') {
    title = 'Employee Site & Factory Expenses Report';
    headers = ['Date', 'Employee', 'Category', 'Description', 'Status', 'Amount (INR)'];
    const filtered = db.employeeExpenses.filter((e) => inDateRange(e.expenseDate));
    rows = filtered.map((e) => [
      e.expenseDate,
      e.employeeName,
      e.category,
      e.description,
      e.approvalStatus,
      String(e.amount),
    ]);
    const total = filtered.filter((e) => e.approvalStatus === 'APPROVED').reduce((s, e) => s + e.amount, 0);
    summaryLine = `Entries: ${filtered.length} | Approved Total: Rs. ${total.toLocaleString('en-IN')}`;
  } else if (type === 'revenue') {
    title = 'Daily Visits, Orders & Revenue Summary Report';
    headers = ['Date', 'Visits', 'Unique Visitors', 'Orders', 'Paid Orders', 'Revenue (INR)', 'Expenses (INR)'];
    const filtered = db.dailyAnalytics
      .filter((d) => inDateRange(d.statDate))
      .sort((a, b) => b.statDate.localeCompare(a.statDate));
    rows = filtered.map((d) => [
      d.statDate,
      String(d.visitCount),
      String(d.uniqueVisitors.length),
      String(d.orderCount),
      String(d.paidOrderCount),
      String(d.grossRevenue),
      String(d.totalExpenses),
    ]);
    const totalRev = filtered.reduce((s, d) => s + d.grossRevenue, 0);
    summaryLine = `Days: ${filtered.length} | Total Revenue: Rs. ${totalRev.toLocaleString('en-IN')}`;
  } else {
    title = 'Verified Payment Transactions Report';
    headers = ['Date', 'Order No', 'Customer', 'Gateway', 'Payment ID', 'Method', 'Status', 'Amount (INR)'];
    const filtered = db.transactions.filter((t) => inDateRange(t.createdAt));
    rows = filtered.map((t) => [
      t.createdAt.slice(0, 10),
      t.orderNumber,
      t.customerName,
      t.gateway,
      t.gatewayPaymentId || t.gatewayOrderId || '-',
      (t.method || '-').toUpperCase(),
      t.status,
      String(t.amount),
    ]);
    const captured = filtered.filter((t) => t.status === 'CAPTURED').reduce((s, t) => s + t.amount, 0);
    summaryLine = `Transactions: ${filtered.length} | Total Captured: Rs. ${captured.toLocaleString('en-IN')}`;
  }

  if (format === 'pdf') {
    const buffer = await generateReportPdfBuffer({ title, headers, rows, summaryLine });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="srihrish-${type}-report.pdf"`);
    res.send(buffer);
    return;
  }

  const escapeCsv = (cell: string) => `"${String(cell ?? '').replace(/"/g, '""')}"`;
  const csv = [headers.map(escapeCsv).join(','), ...rows.map((r) => r.map(escapeCsv).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="srihrish-${type}-report.csv"`);
  res.send(csv);
});
