export type AdminRole = 'SUPER_ADMIN' | 'MANAGER' | 'STAFF';

export interface AdminUser {
  id: string;
  email: string;
  passwordHash: string;
  fullName: string;
  role: AdminRole;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  passwordHash?: string;
  otpHash?: string;
  otpExpiresAt?: string;
  address?: string;
  district?: string;
  state: string;
  gstin?: string;
  totalOrders: number;
  totalSpent: number;
  createdAt: string;
  updatedAt: string;
}

export interface SiteAsset {
  id: string;
  assetKey: string;
  title: string;
  assetUrl: string;
  assetType: 'LOGO' | 'IMAGE' | 'VIDEO' | 'BANNER';
  updatedAt: string;
}

export interface ProductSpec {
  name: string;
  val: string;
}

export interface Product {
  id: string;
  slug: string;
  title: string;
  category: string;
  categoryLabel: string;
  menuTag: string;
  grade: string;
  specBadge: string;
  quoteType: string;
  unitPrice: number;
  factoryMakingPrice: number;
  unitType: string;
  gstPercent: number;
  image: string;
  fallbackImage: string;
  galleryImages: string[];
  subtitle: string;
  desc: string;
  specs: ProductSpec[];
  features: string[];
  highlightSpecs: string[];
  stockStatus: 'IN_STOCK' | 'MADE_TO_ORDER' | 'OUT_OF_STOCK';
  isActive: boolean;
  sortOrder: number;
  updatedAt: string;
}

export interface HeroSlide {
  id: string;
  title: string;
  imageUrl: string;
  altText: string;
  linkUrl?: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
}

export interface ProjectMaterialItem {
  name: string;
  quantity: number;
  unit: string;
  cost: number;
}

export interface CrmProject {
  id: string;
  title: string;
  location: string;
  clientName?: string;
  category: string;
  status: 'ONGOING' | 'COMPLETED';
  startDate: string;
  endDate?: string;
  workDates: string[];
  assignedEmployeeIds: string[];
  materialsUsed: ProjectMaterialItem[];
  totalExpenses: number;
  totalRevenue: number;
  runningFeet?: number;
  description?: string;
  completionImages: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectImage {
  id: string;
  projectId?: string;
  title: string;
  location: string;
  category: string;
  imageUrl: string;
  stageLabel: 'IN_PROGRESS' | 'COMPLETED' | 'BEFORE_AFTER';
  caption?: string;
  completionDate?: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
}

export interface Review {
  id: string;
  name: string;
  location: string;
  role: string;
  stars: number;
  quote: string;
  image: string;
  status: 'PENDING' | 'APPROVED' | 'HIDDEN';
  createdAt: string;
}

export interface Offer {
  id: string;
  code: string;
  title: string;
  bannerText: string;
  discountType: 'PERCENT' | 'FLAT';
  discountValue: number;
  minOrderAmount: number;
  maxDiscountAmount?: number;
  validFrom: string;
  validTo?: string;
  isActive: boolean;
  showInBanner: boolean;
  createdAt: string;
}

export interface StateShippingRule {
  id: string;
  stateName: string;
  districtName: string;
  baseCharge: number;
  perUnitCharge: number;
  freeAboveAmount: number;
  estimatedDays: string;
  isServiceable: boolean;
}

export interface OrderItem {
  id: string;
  productId: string;
  productTitle: string;
  unitType: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'IN_PRODUCTION'
  | 'DISPATCHED'
  | 'DELIVERED'
  | 'CANCELLED';

export type PaymentStatus = 'UNPAID' | 'PAID' | 'FAILED' | 'REFUNDED';

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  offerId?: string;
  offerCode?: string;
  items: OrderItem[];
  subtotal: number;
  discountAmount: number;
  shippingAmount: number;
  taxAmount: number;
  totalAmount: number;
  shippingState: string;
  shippingDistrict: string;
  shippingAddress: string;
  orderNotes?: string;
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  accessToken: string;
  createdAt: string;
  updatedAt: string;
}

export interface Transaction {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  gateway: 'RAZORPAY' | 'CASH' | 'BANK_TRANSFER' | 'UPI_DIRECT';
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  amount: number;
  currency: string;
  method?: string;
  status: 'CREATED' | 'CAPTURED' | 'FAILED' | 'REFUNDED';
  createdAt: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  orderId: string;
  orderNumber: string;
  transactionId?: string;
  customerName: string;
  customerPhone: string;
  pdfUrl: string;
  subtotal: number;
  discountAmount: number;
  shippingAmount: number;
  taxAmount: number;
  totalAmount: number;
  issuedAt: string;
}

export interface Brochure {
  id: string;
  title: string;
  version: string;
  fileUrl: string;
  isActive: boolean;
  createdAt: string;
}

export interface BrochureLead {
  id: string;
  brochureId?: string;
  name: string;
  phone: string;
  email?: string;
  product: string;
  location?: string;
  boundaryLength?: string;
  createdAt: string;
}

export interface Enquiry {
  id: string;
  customerId?: string;
  name: string;
  phone: string;
  district: string;
  productName: string;
  projectScope?: string;
  status: 'NEW' | 'CONTACTED' | 'QUOTED' | 'CONVERTED' | 'CLOSED';
  createdAt: string;
}

export interface Employee {
  id: string;
  fullName: string;
  phone: string;
  role: string;
  dailyWage: number;
  gpayNumber?: string;
  joinedDate: string;
  isActive: boolean;
}

export interface EmployeeWorkLog {
  id: string;
  employeeId: string;
  employeeName: string;
  projectId?: string;
  workDate: string;
  workType: 'FACTORY' | 'FIELD';
  productId?: string;
  productTitle?: string;
  quantityMade?: number;
  unitMakingPrice?: number;
  dailySalaryEarned: number;
  taskDescription: string;
  hoursWorked: number;
  attendanceStatus: 'PRESENT' | 'HALF_DAY' | 'ABSENT';
  siteLocation: string;
  createdAt: string;
}

export interface EmployeeExpense {
  id: string;
  employeeId: string;
  employeeName: string;
  projectId?: string;
  expenseDate: string;
  category: 'FUEL' | 'CRANE_RENT' | 'FOOD' | 'RAW_MATERIAL' | 'REPAIR' | 'TRANSPORT' | 'OTHER';
  amount: number;
  description: string;
  receiptUrl?: string;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
}

export interface EmployeeSalaryPayment {
  id: string;
  employeeId: string;
  employeeName: string;
  paymentDate: string;
  daysPaid: number;
  grossWage: number;
  expenseReimbursement: number;
  netPaid: number;
  paymentMethod: 'GPAY' | 'CASH' | 'BANK_TRANSFER';
  referenceNote?: string;
  createdAt: string;
}

export interface DailyAnalytics {
  statDate: string;
  visitCount: number;
  uniqueVisitors: string[];
  orderCount: number;
  paidOrderCount: number;
  grossRevenue: number;
  totalExpenses: number;
}

export interface NotificationItem {
  id: string;
  targetRole: string;
  title: string;
  message: string;
  type: 'ORDER' | 'PAYMENT' | 'ENQUIRY' | 'REVIEW' | 'EXPENSE' | 'BROCHURE' | 'SALARY' | 'SYSTEM';
  referenceId?: string;
  isRead: boolean;
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  actorId?: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  changes?: Record<string, unknown>;
  createdAt: string;
}

export interface DeletedRecord {
  id: string;
  entityType:
  | 'PRODUCT'
  | 'HERO_SLIDE'
  | 'PROJECT_IMAGE'
  | 'CRM_PROJECT'
  | 'OFFER'
  | 'SHIPPING_RULE'
  | 'REVIEW'
  | 'EMPLOYEE'
  | 'EMPLOYEE_EXPENSE'
  | 'ENQUIRY';
  originalId: string;
  label: string;
  payload: Record<string, unknown>;
  deletedBy: string;
  deletedAt: string;
}

export interface DatabaseSchema {
  adminUsers: AdminUser[];
  siteAssets: SiteAsset[];
  customers: Customer[];
  products: Product[];
  heroSlides: HeroSlide[];
  crmProjects: CrmProject[];
  projectImages: ProjectImage[];
  reviews: Review[];
  offers: Offer[];
  shippingRules: StateShippingRule[];
  orders: Order[];
  transactions: Transaction[];
  invoices: Invoice[];
  brochures: Brochure[];
  brochureLeads: BrochureLead[];
  enquiries: Enquiry[];
  employees: Employee[];
  employeeWorkLogs: EmployeeWorkLog[];
  employeeExpenses: EmployeeExpense[];
  employeeSalaryPayments: EmployeeSalaryPayment[];
  dailyAnalytics: DailyAnalytics[];
  notifications: NotificationItem[];
  activityLogs: ActivityLog[];
  deletedRecords: DeletedRecord[];
  counters: {
    orderSeq: number;
    invoiceSeq: number;
  };
}
