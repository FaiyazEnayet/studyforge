/**
 * Priority channel router directing notifications to in-app, push, email, or
 * SMS based on severity, quiet hours, and user opt-in preferences.
 */

import type { PlannerNotification } from "./digest.js";
import { isInQuietHours, type QuietHoursRule } from "./quiet_hours.js";

export type NotificationChannel = "in_app" | "push" | "email" | "sms";

export interface ChannelPreferences {
  readonly enabledChannels: readonly NotificationChannel[];
  readonly emailThreshold: PlannerNotification["severity"];
  readonly pushThreshold: PlannerNotification["severity"];
  readonly smsThreshold: PlannerNotification["severity"];
}

export interface RoutingDecision {
  readonly notificationId: string;
  readonly channels: readonly NotificationChannel[];
  readonly deferredByQuietHours: boolean;
}

const RANK: Readonly<Record<PlannerNotification["severity"], number>> = {
  info: 1,
  warning: 2,
  critical: 3,
};

/**
 * Determine delivery channels for a single notification.
 */
export function routeNotification(
  notification: PlannerNotification,
  prefs: ChannelPreferences,
  quietRule: QuietHoursRule,
  minuteOfDay: number,
  weekdayIndex: number,
): RoutingDecision {
  const isCrit = notification.severity === "critical";
  const quiet = isInQuietHours(quietRule, minuteOfDay, weekdayIndex, isCrit);
  const enabled = new Set(prefs.enabledChannels);
  const rank = RANK[notification.severity];
  const channels: NotificationChannel[] = [];

  if (enabled.has("in_app")) channels.push("in_app");
  if (!quiet && enabled.has("push") && rank >= RANK[prefs.pushThreshold]) {
    channels.push("push");
  }
  if (enabled.has("email") && rank >= RANK[prefs.emailThreshold]) {
    channels.push("email");
  }
  if (!quiet && enabled.has("sms") && rank >= RANK[prefs.smsThreshold]) {
    channels.push("sms");
  }

  return {
    notificationId: notification.id,
    channels,
    deferredByQuietHours: quiet && !isCrit,
  };
}
