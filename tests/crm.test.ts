import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { INVOICES_DIR, resetDbForTests } from '../src/db/store.js';

let baseUrl = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

test.before(async () => {
  resetDbForTests();
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Public bootstrap has zero default offers/dummy data, includes post/slab making prices, and visit counter works', async () => {
  const bootRes = await fetch(`${baseUrl}/api/public/bootstrap`);
  assert.equal(bootRes.status, 200);
  const boot = (await bootRes.json()) as {
    products: { id: string; factoryMakingPrice: number }[];
    heroSlides: unknown[];
    siteAssets: unknown[];
    shippingRules: unknown[];
    offers: unknown[];
    bannerOffer: unknown;
  };
  assert.ok(boot.products.length >= 6);
  const postProduct = boot.products.find((p) => p.id === 'precast-post');
  const slabProduct = boot.products.find((p) => p.id === 'precast-slab');
  assert.equal(postProduct?.factoryMakingPrice, 55);
  assert.equal(slabProduct?.factoryMakingPrice, 40);
  assert.equal(boot.offers.length, 0);
  assert.equal(boot.bannerOffer, null);
  assert.ok(boot.heroSlides.length >= 4);
  assert.ok(boot.siteAssets.length >= 3);
  assert.ok(boot.shippingRules.length >= 5);

  const visitRes = await fetch(`${baseUrl}/api/public/track-visit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visitorId: 'test-visitor-1' }),
  });
  assert.equal(visitRes.status, 200);
  const visitData = (await visitRes.json()) as { visitCount: number; uniqueVisitors: number };
  assert.equal(visitData.visitCount, 1);
  assert.equal(visitData.uniqueVisitors, 1);
});

test('CRM-created offer, customer register/profile, checkout, payment verification, Invoice PDF, and MyOrders work', async () => {
  const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'admin@srihrishcementworks.com',
      password: 'ChangeMe123!',
    }),
  });
  assert.equal(loginRes.status, 200);
  const { token: adminToken } = (await loginRes.json()) as { token: string };
  const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };

  const offerRes = await fetch(`${baseUrl}/api/admin/offers`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      code: 'FEST10',
      title: 'Festival Offer',
      description: '10% off bulk orders above Rs 10,000',
      discountType: 'PERCENT',
      discountValue: 10,
      minOrderAmount: 10000,
      showInBanner: true,
      isActive: true,
    }),
  });
  assert.equal(offerRes.status, 201);

  const bootAfterOffer = await fetch(`${baseUrl}/api/public/bootstrap`);
  const bootData = (await bootAfterOffer.json()) as { offers: { code: string }[] };
  assert.equal(bootData.offers.length, 1);
  assert.equal(bootData.offers[0].code, 'FEST10');

  const regRes = await fetch(`${baseUrl}/api/public/customers/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '<script>alert(1)</script>Ramesh Kumar',
      phone: '9842199999',
      email: 'ramesh@example.com',
      password: 'Password123',
      address: '10 Main Road, Tenkasi',
      district: 'Tenkasi',
      state: 'Tamil Nadu',
    }),
  });
  assert.equal(regRes.status, 201);
  const regData = (await regRes.json()) as { token: string; customer: { name: string } };
  assert.equal(regData.customer.name, 'alert(1)Ramesh Kumar');

  const checkoutRes = await fetch(`${baseUrl}/api/public/orders/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'Ramesh Kumar',
      customerPhone: '9842199999',
      customerEmail: 'ramesh@example.com',
      shippingState: 'Tamil Nadu',
      shippingDistrict: 'Tenkasi',
      shippingAddress: '10 Main Road, Tenkasi',
      offerCode: 'FEST10',
      items: [{ productId: 'cement-benches', quantity: 10 }],
    }),
  });
  assert.equal(checkoutRes.status, 201);
  const checkout = (await checkoutRes.json()) as {
    orderId: string;
    orderNumber: string;
    accessToken: string;
    amount: number;
    razorpayOrderId: string;
  };
  // 10 * 3800 = 38000 - 10% (3800) + 1500 TN shipping = 35700
  assert.equal(checkout.amount, 35700);

  const verifyRes = await fetch(`${baseUrl}/api/public/payments/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: checkout.orderId,
      razorpayOrderId: checkout.razorpayOrderId,
      razorpayPaymentId: 'pay_test_123456',
      razorpaySignature: 'demo_sig_123456',
      method: 'upi',
    }),
  });
  assert.equal(verifyRes.status, 200);
  const verified = (await verifyRes.json()) as {
    success: boolean;
    invoice: { invoiceNumber: string };
    invoiceDownloadUrl: string;
  };
  assert.equal(verified.success, true);

  const pdfFile = path.join(INVOICES_DIR, `${verified.invoice.invoiceNumber}.pdf`);
  assert.ok(fs.existsSync(pdfFile));

  const myOrdersRes = await fetch(`${baseUrl}/api/public/customers/my-orders`, {
    headers: { Authorization: `Bearer ${regData.token}` },
  });
  assert.equal(myOrdersRes.status, 200);
  const myOrders = (await myOrdersRes.json()) as { orderNumber: string; invoiceDownloadUrl: string }[];
  assert.equal(myOrders.length, 1);
  assert.ok(myOrders[0].invoiceDownloadUrl);
});

test('Admin Factory piece-rate + Field per-day employee salary, manual CRM order, and soft-delete Recovery Bin work', async () => {
  const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'admin@srihrishcementworks.com',
      password: 'ChangeMe123!',
    }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = (await loginRes.json()) as { token: string };
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // Manual CRM Order
  const manualOrderRes = await fetch(`${baseUrl}/api/admin/orders`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      customerName: 'Karthik Builders',
      customerPhone: '9842100001',
      shippingState: 'Tamil Nadu',
      shippingDistrict: 'Tirunelveli',
      shippingAddress: 'Tirunelveli Main Road',
      productId: 'precast-post',
      quantity: 10,
    }),
  });
  assert.equal(manualOrderRes.status, 201);

  // Create Employee -> Log Factory Piece-Rate (20 posts * Rs 55 = 1100) + Field Per-Day (Rs 1000)
  const empRes = await fetch(`${baseUrl}/api/admin/employees`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ fullName: 'Muthu', phone: '9876543210', role: 'Mason & Caster', dailyWage: 1000 }),
  });
  const emp = (await empRes.json()) as { id: string };

  const factoryLogRes = await fetch(`${baseUrl}/api/admin/employee-work`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      employeeId: emp.id,
      workDate: '2026-11-26',
      workType: 'FACTORY',
      productId: 'precast-post',
      quantityMade: 20,
      hoursWorked: 8,
      attendanceStatus: 'PRESENT',
    }),
  });
  assert.equal(factoryLogRes.status, 201);
  const factoryLog = (await factoryLogRes.json()) as { dailySalaryEarned: number };
  assert.equal(factoryLog.dailySalaryEarned, 1100);

  const fieldLogRes = await fetch(`${baseUrl}/api/admin/employee-work`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      employeeId: emp.id,
      workDate: '2026-11-27',
      workType: 'FIELD',
      taskDescription: 'Compound wall installation',
      hoursWorked: 8,
      attendanceStatus: 'PRESENT',
      siteLocation: 'Tenkasi',
    }),
  });
  assert.equal(fieldLogRes.status, 201);
  const fieldLog = (await fieldLogRes.json()) as { dailySalaryEarned: number };
  assert.equal(fieldLog.dailySalaryEarned, 1000);

  await fetch(`${baseUrl}/api/admin/employee-salary-payments`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      employeeId: emp.id,
      daysPaid: 1,
      grossWage: 2100,
      netPaid: 600,
      paymentMethod: 'GPAY',
    }),
  });
  const sumRes = await fetch(`${baseUrl}/api/admin/employees/summary`, { headers: auth });
  const summaries = (await sumRes.json()) as {
    factoryEarnings: number;
    fieldEarnings: number;
    earnedWage: number;
    gpayPaid: number;
    balanceDue: number;
  }[];
  assert.equal(summaries[0].factoryEarnings, 1100);
  assert.equal(summaries[0].fieldEarnings, 1000);
  assert.equal(summaries[0].earnedWage, 2100);
  assert.equal(summaries[0].gpayPaid, 600);
  assert.equal(summaries[0].balanceDue, 1500);

  // Soft-Delete & Restore
  await fetch(`${baseUrl}/api/admin/employees/${emp.id}`, { method: 'DELETE', headers: auth });
  const recRes = await fetch(`${baseUrl}/api/admin/recovery`, { headers: auth });
  const deletedList = (await recRes.json()) as { id: string }[];
  assert.equal(deletedList.length, 1);

  const restoreRes = await fetch(`${baseUrl}/api/admin/recovery/${deletedList[0].id}/restore`, {
    method: 'POST',
    headers: auth,
  });
  assert.equal(restoreRes.status, 200);
});
