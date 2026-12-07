import { LocalNotifications } from '@capacitor/local-notifications';
import { sessionStore } from './mobileStore.js';
import {
  isNativeAndroid,
  configureNativeBackgroundSync,
  pullNativeSyncReport
} from './nativeBridge.js';

export const CHANNEL_DEADLINE = 'nju_deadline_reminders';
export const CHANNEL_NEW_ASSIGNMENT = 'nju_new_assignments';
export const CHANNEL_AUTH = 'nju_auth_alerts';

function hashToInt(str, min = 10000, range = 80000) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return min + (Math.abs(h) % range);
}

function isInQuietHours(dateObj, settings) {
  if (!settings.quietHoursEnabled) return false;
  const startMin = (settings.quietStartHour ?? 23) * 60;
  const endMin = (settings.quietEndHour ?? 7) * 60 + (settings.quietEndMinute ?? 30);
  const curMin = dateObj.getHours() * 60 + dateObj.getMinutes();
  if (startMin > endMin) {
    return curMin >= startMin || curMin < endMin;
  }
  return curMin >= startMin && curMin < endMin;
}

function shiftOutOfQuietHours(dateObj, settings, deadlineMs) {
  if (!isInQuietHours(dateObj, settings)) return dateObj;
  const shifted = new Date(dateObj.getTime());
  const startMin = (settings.quietStartHour ?? 23) * 60;
  const curMin = shifted.getHours() * 60 + shifted.getMinutes();
  if (curMin >= startMin) {
    shifted.setDate(shifted.getDate() + 1);
  }
  shifted.setHours(settings.quietEndHour ?? 7, settings.quietEndMinute ?? 30, 0, 0);
  // Only shift if shifted time is still meaningfully before deadline
  if (deadlineMs && shifted.getTime() >= deadlineMs - 15 * 60 * 1000) {
    return dateObj;
  }
  return shifted;
}

function formatDeadlineShort(iso) {
  if (!iso) return '未设置截止时间';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export async function initReminderEngine() {
  if (!isNativeAndroid()) return { granted: false };

  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_DEADLINE,
      name: '作业临期倒计时提醒',
      description: '作业或测试截止前 24h / 6h / 2h 精准提醒',
      importance: 4,
      visibility: 1,
      vibration: true
    });
    await LocalNotifications.createChannel({
      id: CHANNEL_NEW_ASSIGNMENT,
      name: '新作业发布提醒',
      description: '后台同步检测到新作业或新测试时立即提醒',
      importance: 4,
      visibility: 1,
      vibration: true
    });
    await LocalNotifications.createChannel({
      id: CHANNEL_AUTH,
      name: '平台登录态过期提醒',
      description: '某个平台登录过期需要重新认证时提醒',
      importance: 3,
      visibility: 1
    });
  } catch (err) {
    console.warn('[ReminderEngine] createChannel failed:', err);
  }

  let perm = await LocalNotifications.checkPermissions().catch(() => ({ display: 'prompt' }));
  if (perm.display !== 'granted') {
    perm = await LocalNotifications.requestPermissions().catch(() => ({ display: 'denied' }));
  }

  const settings = sessionStore.getReminderSettings();
  await configureNativeBackgroundSync({
    enabled: Boolean(settings.enabled && settings.notifyNewAssignments),
    intervalMinutes: settings.syncIntervalMinutes || 30
  });

  // Merge any IDs discovered while app was in background
  await mergeBackgroundSyncReport();

  return { granted: perm.display === 'granted' };
}

export async function mergeBackgroundSyncReport() {
  const report = await pullNativeSyncReport();
  if (!report) return null;
  if (Array.isArray(report.knownIds) && report.knownIds.length > 0) {
    const cur = sessionStore.getKnownAssignmentState();
    const merged = Array.from(new Set([...(cur.ids || []), ...report.knownIds]));
    sessionStore.saveKnownAssignmentIds(merged, true);
  }
  return report;
}

export async function getNotificationPermissionState() {
  if (!isNativeAndroid()) return 'web';
  const perm = await LocalNotifications.checkPermissions().catch(() => ({ display: 'denied' }));
  return perm.display;
}

export async function requestNotificationPermission() {
  if (!isNativeAndroid()) return 'web';
  const perm = await LocalNotifications.requestPermissions().catch(() => ({ display: 'denied' }));
  return perm.display;
}

/**
 * Reconciles all assignments:
 * 1) Diffs against knownAssignmentIds to alert on newly published pending items.
 * 2) Cancels stale deadline alarms & schedules fresh 24h / 6h / 2h local notifications for all pending items.
 */
export async function syncRemindersForAssignments(assignments = []) {
  const settings = sessionStore.getReminderSettings();
  const knownState = sessionStore.getKnownAssignmentState();
  const currentIds = assignments.map((a) => a.uid).filter(Boolean);

  let newlyDiscovered = [];
  if (!knownState.initialized) {
    if (currentIds.length > 0) {
      sessionStore.saveKnownAssignmentIds(currentIds, true);
    }
  } else {
    const knownSet = new Set(knownState.ids || []);
    newlyDiscovered = assignments.filter(
      (a) => a.uid && !knownSet.has(a.uid) && a.status === 'pending'
    );
    const mergedIds = Array.from(new Set([...(knownState.ids || []), ...currentIds]));
    sessionStore.saveKnownAssignmentIds(mergedIds, true);
  }

  if (!isNativeAndroid()) {
    return { scheduledCount: 0, newCount: newlyDiscovered.length };
  }

  const perm = await LocalNotifications.checkPermissions().catch(() => ({ display: 'denied' }));
  if (perm.display !== 'granted') {
    return { scheduledCount: 0, newCount: newlyDiscovered.length, permissionDenied: true };
  }

  // 1. Cancel all previously scheduled future deadline reminders so submitted/graded items stop alerting
  try {
    const pending = await LocalNotifications.getPending();
    const toCancel = (pending.notifications || [])
      .filter((n) => n.extra?.kind === 'deadline')
      .map((n) => ({ id: n.id }));
    if (toCancel.length > 0) {
      await LocalNotifications.cancel({ notifications: toCancel });
    }
  } catch (err) {
    console.warn('[ReminderEngine] Failed cancelling old reminders:', err);
  }

  if (!settings.enabled) {
    return { scheduledCount: 0, newCount: newlyDiscovered.length };
  }

  const notificationsToSchedule = [];
  const now = Date.now();

  // 2. Immediate (or quiet-hours deferred) notifications for newly discovered assignments
  if (settings.notifyNewAssignments && newlyDiscovered.length > 0) {
    const sample = newlyDiscovered.slice(0, 5);
    sample.forEach((a, idx) => {
      const deadlineMs = a.deadline ? Date.parse(a.deadline) : 0;
      let fireAt = new Date(now + 1500 + idx * 600);
      if (settings.quietHoursEnabled && (!deadlineMs || deadlineMs - now > 6 * 3600 * 1000)) {
        fireAt = shiftOutOfQuietHours(fireAt, settings, deadlineMs);
      }
      const typeLabel = a.itemType === 'exam' ? '新测试' : '新作业';
      notificationsToSchedule.push({
        id: hashToInt(`new:${a.uid}`, 90000, 90000),
        channelId: CHANNEL_NEW_ASSIGNMENT,
        title: `发现${typeLabel} · ${a.courseName || a.platformShortName}`,
        body: `${a.title}（截止：${formatDeadlineShort(a.deadline)}）`,
        schedule: { at: fireAt, allowWhileIdle: true },
        extra: { kind: 'new', uid: a.uid, platform: a.platform }
      });
    });
  }

  // 3. Schedule 24h / 6h / 2h deadline countdown reminders for all unsubmitted pending assignments
  const leadHours = Array.isArray(settings.deadlineHours) ? settings.deadlineHours : [24, 6, 2];
  for (const a of assignments) {
    if (a.status !== 'pending' || !a.deadline) continue;
    const deadlineMs = Date.parse(a.deadline);
    if (Number.isNaN(deadlineMs) || deadlineMs <= now) continue;

    for (const h of leadHours) {
      const targetMs = deadlineMs - h * 3600 * 1000;
      if (targetMs <= now + 30 * 1000) continue; // already passed this reminder mark

      let fireDate = new Date(targetMs);
      // Respect quiet hours for non-urgent (>2h) notifications
      if (h > 2) {
        fireDate = shiftOutOfQuietHours(fireDate, settings, deadlineMs);
      }
      if (fireDate.getTime() <= now + 10 * 1000) continue;

      const label = h >= 24 ? `${Math.round(h / 24)} 天` : `${h} 小时`;
      const typeLabel = a.itemType === 'exam' ? '测试' : '作业';
      notificationsToSchedule.push({
        id: hashToInt(`dl:${a.uid}:${h}`, 10000, 75000),
        channelId: CHANNEL_DEADLINE,
        title: `距截止不足 ${label} · ${a.courseName || a.platformShortName}`,
        body: `[${typeLabel}] ${a.title}（截止：${formatDeadlineShort(a.deadline)}）`,
        schedule: { at: fireDate, allowWhileIdle: true },
        extra: { kind: 'deadline', uid: a.uid, leadHours: h }
      });
    }
  }

  // Android limits simultaneous pending alarms; keep the soonest 60 reminders
  notificationsToSchedule.sort((a, b) => a.schedule.at.getTime() - b.schedule.at.getTime());
  const capped = notificationsToSchedule.slice(0, 60);

  if (capped.length > 0) {
    try {
      await LocalNotifications.schedule({ notifications: capped });
    } catch (err) {
      console.warn('[ReminderEngine] schedule failed:', err);
    }
  }

  return {
    scheduledCount: capped.filter((n) => n.extra?.kind === 'deadline').length,
    newCount: newlyDiscovered.length
  };
}

export async function updateReminderSettings(patch) {
  const next = sessionStore.saveReminderSettings(patch);
  await configureNativeBackgroundSync({
    enabled: Boolean(next.enabled && next.notifyNewAssignments),
    intervalMinutes: next.syncIntervalMinutes || 30
  });
  const cached = sessionStore.getCache();
  await syncRemindersForAssignments(cached.assignments || []);
  return next;
}

export async function sendTestNotification() {
  if (!isNativeAndroid()) {
    return { ok: false, message: '仅在 Android App 真机上可发送系统通知' };
  }
  let perm = await LocalNotifications.checkPermissions();
  if (perm.display !== 'granted') {
    perm = await LocalNotifications.requestPermissions();
  }
  if (perm.display !== 'granted') {
    return { ok: false, message: '请先在系统设置中授予「南大作业助手」通知权限' };
  }
  await LocalNotifications.schedule({
    notifications: [
      {
        id: hashToInt(`test:${Date.now()}`, 200000, 50000),
        channelId: CHANNEL_NEW_ASSIGNMENT,
        title: '南大作业助手 · 提醒测试成功',
        body: '新作业发现与截止倒计时提醒已就绪（默认 24h / 6h / 2h）',
        schedule: { at: new Date(Date.now() + 2500), allowWhileIdle: true }
      }
    ]
  });
  return { ok: true, message: '测试通知将在 2 秒后弹出' };
}
