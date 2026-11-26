import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import type { AdminRole } from '../types/domain.js';

export interface AuthPayload {
  userId: string;
  email: string;
  fullName: string;
  role: AdminRole;
}

export interface CustomerAuthPayload {
  customerId: string;
  phone: string;
  name: string;
  role: 'CUSTOMER';
}

export interface AuthenticatedRequest extends Request {
  user?: AuthPayload;
}

export interface CustomerAuthenticatedRequest extends Request {
  customer?: CustomerAuthPayload;
}

export function signAdminToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.jwtSecret, { expiresIn: '12h' });
}

export function signCustomerToken(payload: CustomerAuthPayload): string {
  return jwt.sign(payload, env.jwtSecret, { expiresIn: '7d' });
}

export function verifyToken<T>(token: string): T {
  return jwt.verify(token, env.jwtSecret) as T;
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  const token = header?.startsWith('Bearer ') ? header.slice(7) : queryToken;

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    const decoded = verifyToken<AuthPayload>(token);
    if (!['SUPER_ADMIN', 'MANAGER', 'STAFF'].includes(decoded.role)) {
      res.status(403).json({ error: 'Admin role required' });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

export function requireCustomer(req: CustomerAuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : '';

  if (!token) {
    res.status(401).json({ error: 'Please log in as a customer to continue' });
    return;
  }

  try {
    const decoded = verifyToken<CustomerAuthPayload>(token);
    if (decoded.role !== 'CUSTOMER') {
      res.status(403).json({ error: 'Customer account required' });
      return;
    }
    req.customer = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired customer session' });
  }
}

export function requireRole(...allowedRoles: AdminRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }
    next();
  };
}
