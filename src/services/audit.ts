import { randomUUID } from 'node:crypto';
import type { DailyAnalytics, DatabaseSchema, NotificationItem } from '../types/domain.js';

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getOrCreateDailyAnalytics(db: DatabaseSchema, dateStr = todayIsoDate()): DailyAnalytics {
  let entry = db.dailyAnalytics.find((d) => d.statDate === dateStr);
  if (!entry) {
    entry = {
      statDate: dateStr,
      visitCount: 0,
      uniqueVisitors: [],
      orderCount: 0,
      paidOrderCount: 0,
      grossRevenue: 0,
      totalExpenses: 0,
    };
    db.dailyAnalytics.push(entry);
  }
  return entry;
}

export function pushNotification(
  db: DatabaseSchema,
  params: {
    title: string;
    message: string;
    type: NotificationItem['type'];
    referenceId?: string;
    targetRole?: string;
  }
): NotificationItem {
  const notif: NotificationItem = {
    id: `notif-${randomUUID().slice(0, 8)}`,
    targetRole: params.targetRole || 'ADMIN',
    title: params.title,
    message: params.message,
    type: params.type,
    referenceId: params.referenceId,
    isRead: false,
    createdAt: new Date().toISOString(),
  };
  db.notifications.unshift(notif);
  if (db.notifications.length > 250) db.notifications.length = 250;
  return notif;
}

export function logActivity(
  db: DatabaseSchema,
  params: {
    actorId?: string;
    actorName: string;
    action: string;
    entityType: string;
    entityId?: string;
    summary: string;
    changes?: Record<string, unknown>;
  }
): void {
  db.activityLogs.unshift({
    id: `act-${randomUUID().slice(0, 8)}`,
    actorId: params.actorId,
    actorName: params.actorName,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    summary: params.summary,
    changes: params.changes,
    createdAt: new Date().toISOString(),
  });
  if (db.activityLogs.length > 500) db.activityLogs.length = 500;
}
