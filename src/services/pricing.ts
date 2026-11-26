import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import type { DatabaseSchema, Offer, OrderItem, StateShippingRule } from '../types/domain.js';

export interface CheckoutItemInput {
  productId: string;
  quantity: number;
}

export interface PriceQuoteResult {
  items: OrderItem[];
  subtotal: number;
  discountAmount: number;
  shippingAmount: number;
  taxAmount: number;
  totalAmount: number;
  appliedOffer?: Offer;
  shippingRule: StateShippingRule;
}

export function findShippingRule(
  rules: StateShippingRule[],
  stateName: string,
  districtName: string
): StateShippingRule {
  const exact = rules.find(
    (r) =>
      r.isServiceable &&
      r.stateName.toLowerCase() === stateName.trim().toLowerCase() &&
      r.districtName.toLowerCase() === districtName.trim().toLowerCase()
  );
  if (exact) return exact;

  const stateFallback = rules.find(
    (r) =>
      r.isServiceable &&
      r.stateName.toLowerCase() === stateName.trim().toLowerCase() &&
      (r.districtName.toLowerCase() === 'all districts' || r.districtName.toLowerCase() === 'other districts')
  );
  if (stateFallback) return stateFallback;

  throw new Error(`Delivery is currently not configured for ${districtName}, ${stateName}`);
}

export function calculateOrderQuote(
  db: DatabaseSchema,
  params: {
    items: CheckoutItemInput[];
    shippingState: string;
    shippingDistrict: string;
    offerCode?: string;
  }
): PriceQuoteResult {
  if (!params.items.length) {
    throw new Error('At least one product item is required');
  }

  const orderItems: OrderItem[] = [];
  let subtotal = 0;

  for (const input of params.items) {
    const product = db.products.find((p) => p.id === input.productId && p.isActive);
    if (!product) {
      throw new Error(`Product not found or unavailable: ${input.productId}`);
    }
    if (input.quantity <= 0 || !Number.isFinite(input.quantity)) {
      throw new Error(`Invalid quantity for ${product.title}`);
    }

    const lineTotal = Math.round(product.unitPrice * input.quantity * 100) / 100;
    subtotal += lineTotal;
    orderItems.push({
      id: `oi-${randomUUID().slice(0, 8)}`,
      productId: product.id,
      productTitle: product.title,
      unitType: product.unitType,
      quantity: input.quantity,
      unitPrice: product.unitPrice,
      lineTotal,
    });
  }

  let discountAmount = 0;
  let appliedOffer: Offer | undefined;

  if (params.offerCode?.trim()) {
    const code = params.offerCode.trim().toUpperCase();
    const offer = db.offers.find((o) => o.code.toUpperCase() === code && o.isActive);
    if (!offer) {
      throw new Error(`Promo code "${code}" is invalid or expired`);
    }
    if (offer.validTo && new Date(offer.validTo).getTime() < Date.now()) {
      throw new Error(`Promo code "${code}" has expired`);
    }
    if (subtotal < offer.minOrderAmount) {
      throw new Error(`Minimum order of ₹${offer.minOrderAmount.toLocaleString('en-IN')} required for ${code}`);
    }

    if (offer.discountType === 'PERCENT') {
      discountAmount = Math.round((subtotal * offer.discountValue) / 100);
      if (offer.maxDiscountAmount && discountAmount > offer.maxDiscountAmount) {
        discountAmount = offer.maxDiscountAmount;
      }
    } else {
      discountAmount = Math.min(offer.discountValue, subtotal);
    }
    appliedOffer = offer;
  }

  const shippingRule = findShippingRule(db.shippingRules, params.shippingState, params.shippingDistrict);
  const netAfterDiscount = Math.max(0, subtotal - discountAmount);
  const totalQty = orderItems.reduce((sum, item) => sum + item.quantity, 0);

  let shippingAmount = 0;
  if (shippingRule.freeAboveAmount > 0 && netAfterDiscount >= shippingRule.freeAboveAmount) {
    shippingAmount = 0;
  } else {
    shippingAmount = Math.round(shippingRule.baseCharge + shippingRule.perUnitCharge * totalQty);
  }

  const taxAmount = env.business.includeGst ? Math.round((netAfterDiscount * 18) / 100) : 0;
  const totalAmount = Math.round((netAfterDiscount + shippingAmount + taxAmount) * 100) / 100;

  return {
    items: orderItems,
    subtotal,
    discountAmount,
    shippingAmount,
    taxAmount,
    totalAmount,
    appliedOffer,
    shippingRule,
  };
}
