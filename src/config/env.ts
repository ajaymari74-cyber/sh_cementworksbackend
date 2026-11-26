import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL || '',
  supabase: {
    url: process.env.SUPABASE_URL || '',
    publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || '',
    secretKey: process.env.SUPABASE_SECRET_KEY || '',
    jwksUrl: process.env.SUPABASE_JWKS_URL || '',
  },
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-before-production-32chars',
  adminDefaultEmail: process.env.ADMIN_DEFAULT_EMAIL || 'admin@srihrishcementworks.com',
  adminDefaultPassword: process.env.ADMIN_DEFAULT_PASSWORD || 'ChangeMe123!',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
  razorpayDemoMode: process.env.RAZORPAY_DEMO_MODE === 'true' || !process.env.RAZORPAY_KEY_SECRET,
  cloudinaryUrl: process.env.CLOUDINARY_URL || '',
  resendApiKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'Sri Hrish Cement Works <invoices@srihrishcementworks.com>',
  business: {
    name: process.env.BUSINESS_NAME || 'Sri Hrish Cement Works',
    tagline: process.env.BUSINESS_TAGLINE || 'High-Strength Precast RCC Compound Walls & Solutions',
    address:
      process.env.BUSINESS_ADDRESS ||
      '123/36D, Kottai Madan Kovil Street, Vivekananthar Colony, Azath Nagar, Tenkasi - 627811, Tamil Nadu',
    phone: process.env.BUSINESS_PHONE || '+91 86680 37036',
    gstin: process.env.BUSINESS_GSTIN || 'UNREGISTERED',
    includeGst: process.env.INVOICE_INCLUDE_GST === 'true',
  },
};
