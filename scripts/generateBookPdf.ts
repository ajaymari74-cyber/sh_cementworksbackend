import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';

const OUT_DIR = path.resolve(process.cwd(), '../docs');
const OUT_FILE = path.join(OUT_DIR, 'Sri-Hrish-Cement-Works-Fullstack-Master-Book-Ajay-M.pdf');
const LOGO_PATH = path.resolve(process.cwd(), '../public/images/logo/logoforbody.png');

interface TocItem {
  num: string;
  title: string;
  subtitle: string;
  page: number;
}

function drawHeaderFooter(doc: PDFKit.PDFDocument, pageIndex: number, totalPages: number) {
  if (pageIndex === 0) return; // Cover page has no running header
  doc.save();
  const prevBottomMargin = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;

  doc.font('Helvetica').fontSize(8).fillColor('#64748b');
  doc.text('SRI HRISH CEMENT WORKS — FULLSTACK ENGINEERING MASTER BOOK', 48, 24, { width: 350, lineBreak: false });
  doc.text('Author: Ajay M (Fullstack Developer)', 380, 24, { width: 168, align: 'right', lineBreak: false });
  doc.moveTo(48, 38).lineTo(547, 38).strokeColor('#cbd5e1').lineWidth(0.5).stroke();

  doc.moveTo(48, 792).lineTo(547, 792).strokeColor('#cbd5e1').lineWidth(0.5).stroke();
  doc.text('Real-World Production Guide: React 19 • Node.js • TypeScript • PostgreSQL • Razorpay • PDFKit', 48, 800, {
    width: 390,
    lineBreak: false,
  });
  doc.font('Helvetica-Bold').text(`Page ${pageIndex + 1} of ${totalPages}`, 445, 800, {
    width: 102,
    align: 'right',
    lineBreak: false,
  });

  doc.page.margins.bottom = prevBottomMargin;
  doc.restore();
}

function ensureSpace(doc: PDFKit.PDFDocument, neededHeight: number): void {
  if (doc.y + neededHeight > 770) {
    doc.addPage();
    doc.y = 54;
  }
}

function addChapterHeader(
  doc: PDFKit.PDFDocument,
  toc: TocItem[],
  num: string,
  title: string,
  subtitle: string,
  getPageNumber: () => number
) {
  doc.addPage();
  doc.y = 54;
  toc.push({ num, title, subtitle, page: getPageNumber() });

  doc.font('Helvetica-Bold').fontSize(16);
  const titleH = doc.heightOfString(title, { width: 468 });
  const boxH = Math.max(66, 38 + titleH + 10);
  const startY = doc.y;

  doc.roundedRect(48, startY, 500, boxH, 8).fill('#07031a');
  doc.fillColor('#c084fc').font('Helvetica-Bold').fontSize(9.5).text(`CHAPTER ${num}`, 64, startY + 12);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(16).text(title, 64, startY + 28, { width: 468 });
  doc.y = startY + boxH + 12;
  doc.fillColor('#4e3f6e').font('Helvetica-Oblique').fontSize(10).text(subtitle, 48, doc.y, { width: 500 });
  doc.moveDown(1);
}

function addSectionTitle(doc: PDFKit.PDFDocument, heading: string) {
  ensureSpace(doc, 45);
  doc.moveDown(0.4);
  doc.fillColor('#07031a').font('Helvetica-Bold').fontSize(12.5).text(heading, 48, doc.y, { width: 500 });
  doc.moveTo(48, doc.y + 2).lineTo(190, doc.y + 2).strokeColor('#6d28d9').lineWidth(1.5).stroke();
  doc.moveDown(0.5);
}

function addParagraph(doc: PDFKit.PDFDocument, text: string) {
  ensureSpace(doc, 40);
  doc.fillColor('#1e293b').font('Helvetica').fontSize(10).text(text, 48, doc.y, {
    width: 500,
    lineGap: 3.5,
  });
  doc.moveDown(0.55);
}

function addBullets(doc: PDFKit.PDFDocument, items: string[]) {
  for (const item of items) {
    ensureSpace(doc, 26);
    doc.fillColor('#6d28d9').font('Helvetica-Bold').fontSize(10).text('•', 54, doc.y);
    doc.fillColor('#1e293b').font('Helvetica').fontSize(9.8).text(item, 68, doc.y - 12, {
      width: 478,
      lineGap: 3,
    });
    doc.moveDown(0.35);
  }
  doc.moveDown(0.2);
}

function addCallout(doc: PDFKit.PDFDocument, label: string, body: string, bg = '#f5f3ff', border = '#7c3aed') {
  const textHeight = doc.heightOfString(body, { width: 470, lineGap: 3 }) + 34;
  ensureSpace(doc, textHeight + 10);
  const startY = doc.y;
  doc.roundedRect(48, startY, 500, textHeight, 6).fill(bg).strokeColor(border).lineWidth(1).stroke();
  doc.fillColor(border).font('Helvetica-Bold').fontSize(9.5).text(label, 62, startY + 10, { width: 472 });
  doc.fillColor('#1e293b').font('Helvetica').fontSize(9.5).text(body, 62, startY + 25, {
    width: 472,
    lineGap: 3,
  });
  doc.y = startY + textHeight + 12;
}

function addCodeBox(doc: PDFKit.PDFDocument, title: string, code: string) {
  const linesHeight = doc.heightOfString(code, { width: 472, lineGap: 2.2 });
  const boxHeight = Math.max(54, linesHeight + 36);
  ensureSpace(doc, boxHeight + 12);
  const startY = doc.y;
  doc.roundedRect(48, startY, 500, boxHeight, 6).fill('#0f172a');
  doc.fillColor('#93c5fd').font('Helvetica-Bold').fontSize(8.5).text(title, 60, startY + 8, { width: 476 });
  doc.fillColor('#e2e8f0').font('Courier').fontSize(8.3).text(code, 60, startY + 23, {
    width: 476,
    lineGap: 2.2,
  });
  doc.y = startY + boxHeight + 12;
}

function drawDiagramBox(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  sub: string,
  fill = '#eef2ff',
  stroke = '#4f46e5'
) {
  doc.roundedRect(x, y, w, h, 6).fill(fill).strokeColor(stroke).lineWidth(1.2).stroke();
  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(8.8).text(title, x + 6, y + 8, { width: w - 12, align: 'center' });
  doc.fillColor('#475569').font('Helvetica').fontSize(7.5).text(sub, x + 6, y + 22, { width: w - 12, align: 'center' });
}

function drawArrow(doc: PDFKit.PDFDocument, x1: number, y1: number, x2: number, y2: number, label = '') {
  doc.save();
  doc.moveTo(x1, y1).lineTo(x2, y2).strokeColor('#4e3f6e').lineWidth(1.2).stroke();
  // Arrowhead
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const len = 6;
  doc
    .moveTo(x2, y2)
    .lineTo(x2 - len * Math.cos(angle - Math.PI / 6), y2 - len * Math.sin(angle - Math.PI / 6))
    .lineTo(x2 - len * Math.cos(angle + Math.PI / 6), y2 - len * Math.sin(angle + Math.PI / 6))
    .closePath()
    .fill('#4e3f6e');
  if (label) {
    doc.fillColor('#4e3f6e').font('Helvetica-Bold').fontSize(7.2).text(label, (x1 + x2) / 2 - 38, (y1 + y2) / 2 - 11, {
      width: 76,
      align: 'center',
    });
  }
  doc.restore();
}

function drawArchitectureDiagram(doc: PDFKit.PDFDocument) {
  ensureSpace(doc, 225);
  const y0 = doc.y;
  doc.roundedRect(48, y0, 500, 210, 8).fill('#f8fafc').strokeColor('#cbd5e1').lineWidth(1).stroke();
  doc.fillColor('#07031a').font('Helvetica-Bold').fontSize(9.5).text('FIG 3.1: LIVE SYSTEM ARCHITECTURE & DATA FLOW', 60, y0 + 10);

  drawDiagramBox(doc, 65, y0 + 36, 135, 48, 'Customer Browser', 'Public Website + Checkout\n+ MyOrders (React + Vite)', '#eff6ff', '#2563eb');
  drawDiagramBox(doc, 65, y0 + 132, 135, 48, 'Admin CRM Portal', 'MD Dashboard (/admin)\nOrders, Staff, Recovery', '#f5f3ff', '#7c3aed');
  drawDiagramBox(doc, 240, y0 + 82, 130, 54, 'Backend API Server', 'Node.js + TypeScript\nExpress + Auth + Zod', '#ecfdf5', '#059669');
  drawDiagramBox(doc, 405, y0 + 36, 125, 48, 'PostgreSQL (Supabase)', '24 Tables + ACID Txns\n+ Live Realtime', '#fff7ed', '#ea580c');
  drawDiagramBox(doc, 405, y0 + 96, 125, 44, 'Razorpay Gateway', 'UPI / Cards + Webhooks\nHMAC-SHA256 Verified', '#fef2f2', '#dc2626');
  drawDiagramBox(doc, 405, y0 + 150, 125, 44, 'PDFKit + Storage', 'Auto Invoice PDFs\nImages + Brochures', '#f0f9ff', '#0284c7');

  drawArrow(doc, 200, y0 + 60, 240, y0 + 98, 'HTTPS REST');
  drawArrow(doc, 200, y0 + 154, 240, y0 + 118, 'JWT Auth');
  drawArrow(doc, 370, y0 + 95, 405, y0 + 60, 'SQL');
  drawArrow(doc, 370, y0 + 112, 405, y0 + 118, 'Pay API');
  drawArrow(doc, 370, y0 + 125, 405, y0 + 168, 'PDF/File');

  doc.y = y0 + 222;
}

function drawPaymentSequenceDiagram(doc: PDFKit.PDFDocument) {
  ensureSpace(doc, 220);
  const y0 = doc.y;
  doc.roundedRect(48, y0, 500, 205, 8).fill('#f8fafc').strokeColor('#cbd5e1').lineWidth(1).stroke();
  doc.fillColor('#07031a').font('Helvetica-Bold').fontSize(9.5).text('FIG 9.1: TAMPER-PROOF PAYMENT GATEWAY & AUTO-INVOICE FLOW', 60, y0 + 10);

  const steps = [
    ['1. Checkout Request', 'Browser sends productId, qty, state, offerCode (NO price from client)'],
    ['2. Server Quote', 'Backend reads DB prices + State Shipping + Offer -> calculates exact INR total'],
    ['3. Create Gateway Order', 'Backend calls Razorpay API -> gets razorpay_order_id -> saves PENDING_PAYMENT'],
    ['4. Customer Pays', 'Razorpay Checkout Modal handles UPI / Card / OTP securely (PCI-DSS compliant)'],
    ['5. Signature + Webhook', 'Backend verifies HMAC-SHA256 signature & payment.captured webhook idempotently'],
    ['6. Auto PDF & Notify', 'PDFKit generates SHCW-2026-XXXX.pdf -> marks order PAID -> triggers Alerts'],
  ];

  let sy = y0 + 32;
  steps.forEach(([title, desc], idx) => {
    doc.roundedRect(62, sy, 145, 22, 4).fill('#4e3f6e');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.2).text(title, 68, sy + 7, { width: 133 });
    doc.fillColor('#1e293b').font('Helvetica').fontSize(8.4).text(desc, 218, sy + 7, { width: 316 });
    if (idx < steps.length - 1) {
      drawArrow(doc, 134, sy + 22, 134, sy + 28);
    }
    sy += 28;
  });

  doc.y = y0 + 216;
}

export async function generateBookPdf() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 54, bottom: 54, left: 48, right: 48 },
    bufferPages: true,
    info: {
      Title: 'Sri Hrish Cement Works — Fullstack Engineering & Enterprise CRM Master Guide',
      Author: 'Ajay M (Fullstack Developer)',
      Subject: 'React 19, Node.js, TypeScript, Express, PostgreSQL, Razorpay, PDFKit & Cloud Deployment',
    },
  });

  const stream = fs.createWriteStream(OUT_FILE);
  doc.pipe(stream);

  const toc: TocItem[] = [];
  const getPageNum = () => doc.bufferedPageRange().count;

  // ==========================================================================
  // COVER PAGE
  // ==========================================================================
  doc.rect(0, 0, doc.page.width, doc.page.height).fill('#07031a');
  doc.rect(0, 0, 18, doc.page.height).fill('#7c3aed');

  if (fs.existsSync(LOGO_PATH)) {
    try {
      doc.roundedRect(54, 54, 150, 56, 8).fill('#ffffff');
      doc.image(LOGO_PATH, 62, 60, { fit: [134, 44], align: 'center', valign: 'center' });
    } catch {
      // Ignore if image decode unsupported
    }
  }

  doc.fillColor('#c084fc').font('Helvetica-Bold').fontSize(11).text('REAL-WORLD PRODUCTION ENGINEERING BOOK', 54, 150);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(28).text(
    'Building a Full-Stack Business Website, Live CRM & Payment Platform',
    54,
    176,
    { width: 485, lineGap: 4 }
  );

  doc.fillColor('#cbd5e1').font('Helvetica').fontSize(13).text(
    'Complete Step-by-Step Guide Using React 19, Vite, Node.js, TypeScript, Express, PostgreSQL (Supabase), Razorpay Gateway, PDFKit Invoices, Security & Free Cloud Deployment',
    54,
    292,
    { width: 475, lineGap: 5 }
  );

  // Case study card
  doc.roundedRect(54, 395, 480, 130, 10).fill('#130b2c').strokeColor('#4e3f6e').lineWidth(1.2).stroke();
  doc.fillColor('#fde047').font('Helvetica-Bold').fontSize(10).text('PRODUCTION CASE STUDY', 72, 412);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(15).text('Sri Hrish Cement Works — Tenkasi, Tamil Nadu', 72, 430);
  doc.fillColor('#cbd5e1').font('Helvetica').fontSize(10).text(
    '• Public Storefront + Customer Login, Profile & MyOrders Portal\n• Live State Shipping Calculator, Active Offers & Dynamic Catalog\n• Standalone Admin CRM: Orders, Employees Salary (GPay/Cash), Projects, Expenses & Recovery Bin\n• Automated Payment Verification & Server-Side Customer Invoice PDF Generation',
    72,
    454,
    { width: 444, lineGap: 3 }
  );

  // Author badge
  doc.roundedRect(54, 650, 480, 96, 10).fill('#1e1b4b');
  doc.fillColor('#c084fc').font('Helvetica-Bold').fontSize(10).text('WRITTEN & ENGINEERED BY', 74, 668);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(21).text('Ajay M', 74, 686);
  doc.fillColor('#e2e8f0').font('Helvetica').fontSize(11).text('Fullstack Developer • Architecture, Backend Security & Modern React UI', 74, 714);

  // Reserve Page 2 for Table of Contents (filled at the end using switchToPage!)
  doc.addPage();
  const tocPageIndex = 1;

  // ==========================================================================
  // CHAPTER 1
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '01',
    'Introduction & Top 1% Fullstack Developer Mindset',
    'How building Sri Hrish Cement Works transforms you from a tutorial coder into a production engineer.',
    getPageNum
  );
  addSectionTitle(doc, '1.1 Why This Project Is Worth 10 Tutorial Clones');
  addParagraph(
    doc,
    'Most beginners build static landing pages or toy to-do lists that never touch real money, real security threats, or real business operations. In contrast, Sri Hrish Cement Works is a complete commercial platform serving real manufacturing operations in Tenkasi, Tamil Nadu — handling customer orders, state-wise transport pricing, online UPI/Card payments, automated PDF tax/business invoices, staff attendance, GPay/Cash salary payouts, and disaster recovery.'
  );
  addCallout(
    doc,
    'TOP 1% DEVELOPER RULE #1: THINK IN DATA INTEGRITY & FAILURE MODES',
    'Top 1% engineers never ask only "Does it work on my laptop?". They ask: What happens if a customer closes the browser right after paying on UPI? What happens if someone edits the price in Chrome DevTools before clicking Pay? What happens if an admin accidentally deletes an employee or product? Every architecture choice in this book solves those exact production failures.'
  );
  addSectionTitle(doc, '1.2 What Skills You Master in This Book');
  addBullets(doc, [
    'React 19 + Vite: Component isolation, separate modular CSS architecture, Hooks (useState, useEffect, useCallback, useRef), and lazy code splitting for fast mobile performance.',
    'Node.js + TypeScript + Express: Type-safe REST APIs, custom Middleware pipelines, multipart file uploads, and Zod schema validation.',
    'Authentication & Security: Bcrypt password salting & hashing, JWT stateless sessions, Role-Based Access Control (RBAC), and XSS/input sanitization.',
    'PostgreSQL & Data Modeling: Relational ACID schemas, foreign keys, daily analytics aggregation, soft-delete Recovery Bin, and full JSON backups.',
    'Payment Gateways & Background Workflows: Razorpay HMAC-SHA256 verification, idempotent webhooks, server-side PDFKit invoice generation, OTP/Email/SMS/Notification pipelines.',
    'Zero-Cost Cloud Deployment: Hosting React on Vercel, Express on Render, and PostgreSQL on Supabase safely with HTTPS and environment secrets.',
  ]);

  // ==========================================================================
  // CHAPTER 2
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '02',
    'How to Choose the Best Tech Stack (And Why We Chose Ours)',
    'Engineering trade-offs behind React, TypeScript, Express, PostgreSQL, Razorpay, and Free Hosting.',
    getPageNum
  );
  addSectionTitle(doc, '2.1 The Golden Criteria for Business Software');
  addParagraph(
    doc,
    'When selecting a tech stack for a real business, evaluate 5 dimensions: (1) Financial Data Safety (ACID compliance), (2) Developer Velocity (shared language & strong typing), (3) Security Ecosystem (battle-tested auth & payment SDKs), (4) Performance on Indian 4G networks, and (5) Free-to-Start Cloud Economics.'
  );
  addBullets(doc, [
    'Frontend — React 19 + Vite: Instant Hot Module Replacement, smallest production JS bundles via Rollup/Rolldown tree-shaking, and clean separation of public storefront vs. /admin CRM.',
    'Backend — Node.js + TypeScript + Express: Using TypeScript across Express lets us catch data bugs at compile time, share domain types (Order, Product, Employee), and use official Node SDKs for Razorpay & PDFKit.',
    'Database — PostgreSQL (Supabase): Unlike MongoDB (NoSQL), PostgreSQL enforces strict table schemas, foreign keys, and ACID transactions. You never want an invoice created without a matching payment or an employee salary paid to a nonexistent ID.',
    'Payment Gateway — Razorpay (India): Rs. 0 monthly maintenance fee, native UPI/GPay/PhonePe/Card support, PCI-DSS Level 1 security, and cryptographic webhook verification.',
    'PDF Engine — PDFKit: Generates crisp vector A4 invoices in <150ms directly in Node memory without installing a heavy 300MB headless Chrome browser on free servers.',
  ]);

  // ==========================================================================
  // CHAPTER 3
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '03',
    'System Architecture & Live Data Flow',
    'Visualizing how browser requests, APIs, database transactions, storage, and payment webhooks interact.',
    getPageNum
  );
  drawArchitectureDiagram(doc);
  addSectionTitle(doc, '3.1 End-to-End Request Lifecycle');
  addParagraph(
    doc,
    '1) When a visitor opens the website, App.jsx fires a lightweight POST /api/public/track-visit beacon (incrementing daily visits) and GET /api/public/bootstrap to load live products, hero slides, project completion photos, approved reviews, active offers, and site logos directly from the database.\n2) When an admin opens /admin, the public header and footer disappear, rendering a dedicated standalone CRM interface authenticated by a Bearer JWT token.\n3) Every mutation (adding an expense, paying an employee via GPay/Cash, confirming an order, or soft-deleting a record) updates the database, pushes a notification, and writes an immutable entry to activity_logs.'
  );

  // ==========================================================================
  // CHAPTER 4
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '04',
    'Frontend Engineering — React 19 Hooks, Structure & Performance',
    'How useState, useEffect, useCallback, useRef, folder organization, and separate CSS work in production.',
    getPageNum
  );
  addSectionTitle(doc, '4.1 Organized Folder & Separate CSS Architecture');
  addParagraph(
    doc,
    'Putting 6,600+ lines of CSS in a single file slows maintenance and causes accidental style collisions between the public website and the Admin CRM. By organizing src/ into dedicated component/page folders with separate CSS files (Navbar.css, CheckoutPage.css, AdminDashboardPage.css, CustomerPortal.css), each UI unit owns its styling cleanly.'
  );
  addSectionTitle(doc, '4.2 React Hooks Deep Dive (What, Why & How)');
  addBullets(doc, [
    'useState(initialValue): Stores reactive UI state (cart items, active tab, modal visibility, form fields). Calling the setter schedules a re-render with the new state snapshot.',
    'useEffect(fn, deps): Synchronizes React with external systems — fetching /api/public/bootstrap on mount ([]), tracking browser back/forward popstate events, or calling /api/public/quote whenever cart or shippingState changes. Always return a cleanup function (e.g., clearInterval or cancelled flag) to prevent memory leaks!',
    'useCallback(fn, deps): Memoizes handler functions like handleNext/handlePrev in HeroSlider & TestimonialsSection so child effects and timers do not restart unnecessarily on every render.',
    'useRef(initialValue): Holds mutable values across renders WITHOUT triggering a re-render (e.g., touchStartX swipe coordinates in ProjectsSection, timer IDs, or DOM refs for click-outside detection).',
  ]);
  addCodeBox(
    doc,
    'REAL PROJECT EXAMPLE: Safe Async Quote Sync with Cleanup (CheckoutPage.jsx)',
    `useEffect(() => {\n  if (!cart.length) return;\n  let cancelled = false;\n  calculateQuote({ items: cart, shippingState, shippingDistrict, offerCode })\n    .then((res) => { if (!cancelled) setQuote(res); })\n    .catch((err) => { if (!cancelled) setQuoteError(err.message); });\n  return () => { cancelled = true; }; // Prevents stale race condition!\n}, [cart, shippingState, shippingDistrict, offerCode]);`
  );

  // ==========================================================================
  // CHAPTER 5
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '05',
    'Backend Engineering — Node.js, TypeScript & Express Middleware',
    'Understanding Express routes, Middleware pipelines, what breaks without them, and Zod validation.',
    getPageNum
  );
  addSectionTitle(doc, '5.1 What Is Middleware & Why Is It Critical?');
  addParagraph(
    doc,
    'In Express, Middleware is a chain of functions (req, res, next) that execute BEFORE your final route handler. Think of middleware as airport security checkpoints: every request must pass through security headers, CORS validation, JSON body parsing, authentication, and input validation before touching your database.'
  );
  addBullets(doc, [
    'helmet(): Sets HTTP security headers (X-Content-Type-Options, X-Frame-Options, etc.). Issue without it: attackers can embed your CRM inside hidden iframes (clickjacking) or sniff MIME types.',
    'cors({ origin }): Restricts which frontend domains can call your API. Issue without it: malicious websites can trick a logged-in admin browser into making unauthorized requests.',
    'express.json({ verify }): Parses incoming JSON and saves rawBody bytes. Why rawBody matters: Razorpay webhook signature verification fails if JSON whitespace is altered before HMAC verification!',
    'requireAdmin / requireCustomer / requireRole(...): Verifies JWT signature and user role before allowing access to /api/admin/* or /api/public/customers/my-orders.',
    'Zod Schema Validation: Rejects malformed phone numbers, negative quantities, or missing fields with HTTP 400 before any database write occurs.',
  ]);
  addCodeBox(
    doc,
    'REAL PROJECT EXAMPLE: Role-Based Middleware Guard (server/src/middleware/auth.ts)',
    `export function requireRole(...allowedRoles: AdminRole[]) {\n  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {\n    if (!req.user) return res.status(401).json({ error: 'Auth required' });\n    if (!allowedRoles.includes(req.user.role)) {\n      return res.status(403).json({ error: 'Insufficient permissions' });\n    }\n    next(); // Security check passed -> proceed to route handler\n  };\n}`
  );

  // ==========================================================================
  // CHAPTER 6
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '06',
    'Authentication, Input Sanitization & Password Hashing',
    'How bcryptjs hashing, salting, JWT tokens, OTP verification, and XSS sanitization protect user accounts.',
    getPageNum
  );
  addSectionTitle(doc, '6.1 How Password Hashing Works (bcryptjs)');
  addParagraph(
    doc,
    'Never store plain-text passwords in a database. If a database backup leaks, plain-text passwords compromise every user. Instead, we use bcryptjs with a cost factor (salt rounds = 10). Bcrypt generates a unique random 128-bit Salt per user and hashes (Salt + Password) through 2^10 key-stretching rounds. Even if two customers pick the exact same password, their stored hashes are completely different, and brute-force GPU cracking becomes computationally infeasible.'
  );
  addSectionTitle(doc, '6.2 Input Sanitization & JWT Stateless Sessions');
  addBullets(doc, [
    'Input Sanitization (sanitizeText & sanitizePhone): Strips HTML/script tags (<script>, control chars) before persisting user names, reviews, or enquiries, neutralizing Stored XSS attacks.',
    'JWT (JSON Web Token): After verifying password/OTP, the server signs { customerId, phone, role } with HMAC-SHA256 using JWT_SECRET. Every API call sends Authorization: Bearer <token>.',
    'OTP Verification Security: Generated 6-digit OTPs are hashed with bcrypt, stored with a strict 10-minute expiration timestamp (otpExpiresAt), and cleared immediately upon verification.',
  ]);

  // ==========================================================================
  // CHAPTER 7
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '07',
    'Database Design, PostgreSQL Schemas & Live Data Sharing',
    'Relational tables, ACID integrity, Soft-Delete Recovery Bin, JSON Backups, and viewing live DB data.',
    getPageNum
  );
  addSectionTitle(doc, '7.1 Why PostgreSQL Over NoSQL (MongoDB / Firebase)?');
  addParagraph(
    doc,
    'In a business CRM, financial totals must always reconcile: Order Total = Items Subtotal - Offer Discount + State Shipping. PostgreSQL provides ACID Transactions (Atomicity, Consistency, Isolation, Durability), foreign-key constraints, CHECK constraints (e.g., quantity > 0), and instant SQL SUM/GROUP BY queries for daily revenue & employee salary calculations.'
  );
  addSectionTitle(doc, '7.2 Core Table Groups (24 Production Tables)');
  addBullets(doc, [
    'Identity & Security: admin_users, customers (with password_hash, otp_hash, gstin), site_assets (logos/banners fetched from DB).',
    'Storefront CMS: products, product_images, hero_slides, offers, state_shipping_rules, reviews, brochures, brochure_leads, enquiries.',
    'Commerce & Money: orders, order_items, transactions (gateway_payment_id UNIQUE), invoices (sequential SHCW-2026-XXXX).',
    'Operations & HR: employees, employee_work_logs (dates worked & hours), employee_expenses (fuel/crane/food + approval), employee_salary_payments (GPay/Cash), projects (crew, materials, days, revenue, expenses).',
    'Safety & Observability: daily_analytics, visitor_logs, notifications, activity_logs, and deleted_records (Soft-Delete Recovery Bin).',
  ]);
  addSectionTitle(doc, '7.3 Soft-Delete Recovery, Backup & Live Database Viewing');
  addParagraph(
    doc,
    'Whenever an admin deletes a product, employee, project, or offer, our backend moves the complete JSON snapshot into deleted_records instead of destroying it forever. From the CRM Recovery Bin, one click restores the record safely. Additionally, /api/admin/backup/export downloads a full JSON snapshot. In Supabase production, you can view and share live table rows via Supabase Table Editor, filtered read-only Postgres roles, or our CRM dashboard live KPIs.'
  );

  // ==========================================================================
  // CHAPTER 8
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '08',
    'APIs Masterclass — REST, GraphQL, Webhooks & WebSockets',
    'How modern web applications communicate: choosing the right API pattern for every feature.',
    getPageNum
  );
  addBullets(doc, [
    'REST API (Used for Storefront & CRM CRUD): Standard HTTP verbs (GET /products, POST /orders/checkout, PATCH /orders/:id/status, DELETE /employees/:id). Simple, cacheable, stateless, and universal across browsers and mobile apps.',
    'Webhooks (Used for Razorpay Payments): "Reverse APIs". Instead of your server asking Razorpay every second "Did the user pay?", Razorpay pushes an HTTPS POST to /api/webhooks/razorpay the instant UPI payment clears — guaranteed even if the user closes Chrome!',
    'WebSockets / Realtime (Used for Live CRM Alerts & Analytics): Full-duplex persistent TCP connection where server pushes instant updates (e.g., new order bell ring or live visit counter) without page refresh. Supabase Realtime streams PostgreSQL WAL changes over WebSockets.',
    'GraphQL (Alternative Query Language): Single /graphql endpoint where the client specifies exact fields needed. Best for huge multi-client apps with deeply nested data; REST + TypeScript is faster and simpler for a focused business CRM.',
  ]);

  // ==========================================================================
  // CHAPTER 9
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '09',
    'Payment Gateway Deep Dive (Razorpay Implementation)',
    'Step-by-step secure payment workflow, anti-tampering price calculation, and signature verification.',
    getPageNum
  );
  drawPaymentSequenceDiagram(doc);
  addCodeBox(
    doc,
    'CRITICAL SECURITY CODE: HMAC-SHA256 Signature Check (paymentService.ts)',
    `const expected = crypto\n  .createHmac('sha256', env.razorpayKeySecret)\n  .update(\`\${razorpayOrderId}|\${razorpayPaymentId}\`)\n  .digest('hex');\n// Timing-safe comparison prevents side-channel timing attacks!\nreturn crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(razorpaySignature));`
  );
  addCallout(
    doc,
    'NEVER TRUST CLIENT-SIDE PRICES OR PAYMENT FLAGS',
    'A hacker can intercept browser JavaScript and send totalAmount: 1 to your API. That is why POST /api/public/orders/checkout accepts ONLY productId, quantity, shippingState, and offerCode. The backend looks up real unit prices in PostgreSQL, computes state shipping and promo discounts, and creates the Razorpay Order on the server.'
  );

  // ==========================================================================
  // CHAPTER 10
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '10',
    'Background Workflows — PDF Invoices, OTP, Email, SMS & Alerts',
    'How automated invoices, customer notifications, and multi-channel messaging execute reliably.',
    getPageNum
  );
  addBullets(doc, [
    'Server-Side PDF Invoice Generation (PDFKit): On verified payment, finalizeSuccessfulPayment() increments invoiceSeq, creates invoice SHCW-2026-XXXX, renders the vector A4 PDF with Sri Hrish branding, items, shipping, and PAID stamp, saves it to /uploads/invoices (or Supabase Storage), and attaches a token-protected download URL.',
    'Email Delivery (Resend / Brevo): Once invoice PDF buffer is ready, call resend.emails.send({ to: customer.email, subject: "Invoice SHCW-...", attachments: [{ filename, content: pdfBuffer }] }).',
    'OTP & SMS Pipeline (MSG91 / Twilio / Fast2SMS): Backend generates random 6-digit OTP, stores bcrypt hash + 10-min expiry in DB, calls SMS provider REST API over HTTPS, and verifies user input via bcrypt.compareSync.',
    'In-App CRM Notifications: Every order, payment, review, enquiry, brochure lead, and salary payout calls pushNotification() to alert Managing Director BS. Kannan immediately inside /admin.',
  ]);

  // ==========================================================================
  // CHAPTER 11
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '11',
    'Business Logics Implemented in Sri Hrish CRM',
    'Exact formulas for State Shipping, Offers Visibility, Employee Salary (GPay/Cash), and Project Profit.',
    getPageNum
  );
  addBullets(doc, [
    'Conditional Offers Section: The public OffersSection checks activeOffers.filter(o => o.isActive). If zero offers are active in the database, the entire Offers section stays hidden; as soon as Admin activates an offer in CRM, it appears dynamically on the storefront!',
    'State Shipping Engine: Matches exact (stateName, districtName) first (e.g., Tenkasi: Rs. 1,500, free above Rs. 45,000), then falls back to state-wide rule (e.g., Kerala: Rs. 5,500, free above Rs. 1,20,000).',
    'Employee Account & Salary Calculation: daysWorked = sum(PRESENT=1, HALF_DAY=0.5). earnedWage = daysWorked * dailyWage. balanceDue = earnedWage + approvedExpenses - sum(salaryPayments via GPay or Cash).',
    'Project Accounting: Tracks assigned employees, materials count & cost, work dates (daysOfWorking = workDates.length), total expenses, total revenue, and Net Profit = totalRevenue - totalExpenses.',
  ]);

  // ==========================================================================
  // CHAPTER 12
  // ==========================================================================
  addChapterHeader(
    doc,
    toc,
    '12',
    'Free & Safe Production Deployment Guide',
    'Launching your Frontend, Backend, PostgreSQL Database, and Live Razorpay Payments at Rs. 0/month.',
    getPageNum
  );
  addBullets(doc, [
    'Step 1 — Supabase PostgreSQL (Free): Create a project in ap-south-1 (Mumbai), run supabase/migrations/001_initial_schema.sql and supabase/seed.sql in the SQL Editor, and copy your pooled DATABASE_URL.',
    'Step 2 — Render Backend (Free): Connect GitHub repo using render.yaml (rootDir: server, buildCommand: npm install && npm run build, startCommand: npm start). Add DATABASE_URL, JWT_SECRET, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, and FRONTEND_URL.',
    'Step 3 — Vercel Frontend (Free): Deploy root directory with vercel.json SPA rewrites. Set VITE_API_BASE_URL to your Render API URL and VITE_RAZORPAY_KEY_ID to your Razorpay public key.',
    'Step 4 — Razorpay Webhook & Live KYC: Register https://your-api.onrender.com/api/webhooks/razorpay inside Razorpay Dashboard for payment.captured and payment.failed events. Switch RAZORPAY_DEMO_MODE=false.',
  ]);
  addCallout(
    doc,
    'FINAL MESSAGE FROM AJAY M (FULLSTACK DEVELOPER)',
    'You now own not just a business website, but a real-world, modular, tested, production-grade Fullstack CRM & Payment Architecture. Study every module, customize it, and deploy with confidence!'
  );

  // ==========================================================================
  // POPULATE TABLE OF CONTENTS / BOOK INDEX ON PAGE 2
  // ==========================================================================
  const totalPages = doc.bufferedPageRange().count;
  doc.switchToPage(tocPageIndex);
  doc.y = 54;
  doc.fillColor('#07031a').font('Helvetica-Bold').fontSize(20).text('Table of Contents (Book Index)', 48, 54);
  doc.fillColor('#64748b').font('Helvetica').fontSize(10).text(
    'Sri Hrish Cement Works — Complete Fullstack Engineering Guide by Ajay M',
    48,
    80
  );
  doc.moveTo(48, 98).lineTo(547, 98).strokeColor('#7c3aed').lineWidth(1.5).stroke();

  let ty = 114;
  for (const item of toc) {
    doc.roundedRect(48, ty, 32, 22, 4).fill('#4e3f6e');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9.5).text(item.num, 48, ty + 7, { width: 32, align: 'center' });
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10.5).text(item.title, 90, ty + 2, { width: 405 });
    doc.fillColor('#64748b').font('Helvetica').fontSize(8.3).text(item.subtitle, 90, ty + 16, { width: 405 });
    doc.fillColor('#4e3f6e').font('Helvetica-Bold').fontSize(11).text(`p. ${item.page}`, 500, ty + 6, { width: 47, align: 'right' });
    doc.moveTo(48, ty + 36).lineTo(547, ty + 36).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
    ty += 44;
  }

  // Apply headers & footers across all pages
  for (let i = 0; i < totalPages; i++) {
    doc.switchToPage(i);
    drawHeaderFooter(doc, i, totalPages);
  }

  doc.end();
  await new Promise<void>((resolve, reject) => {
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
  console.log(`Generated PDF book (${totalPages} pages): ${OUT_FILE}`);
}

generateBookPdf().catch((err) => {
  console.error(err);
  process.exit(1);
});
