# sh_cementworksbackend

Backend API & CRM service for **Sri Hrish Cement Works** (`srihrishcementworks.com`).

## Tech Stack
- **Runtime:** Node.js + TypeScript + Express
- **Database:** Supabase PostgreSQL (`pg`) with local JSON fallback (`data/db.json`)
- **Supabase Auth / Client:** `@supabase/server`
- **Payments:** Razorpay Order & Signature/Webhook Verification
- **Invoices:** PDFKit automated invoice generation

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

## Build & Production Start

```bash
npm run build
npm start
```

## Health Check
- `GET /api/health`
