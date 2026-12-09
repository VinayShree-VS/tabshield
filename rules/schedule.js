// Tab-limit schedule: a different limit on chosen days and hours
// (e.g. 5 tabs Mon–Fri 09:00–18:00, the normal limit otherwise). Pure, unit-tested.

export const DEFAULT_SCHEDULE = Object.freeze({
  enabled: false,
  days: [1, 2, 3, 4, 5], // 0 = Sunday … 6 = Saturday
  start: '09:00',
  end: '18:00',
  tabLimit: 5, // 0 = unlimited
});

/** "09:30" -> 570, invalid -> null */
export function parseHM(value) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function sanitizeSchedule(input) {
  const s = input && typeof input === 'object' ? input : {};
  const d = DEFAULT_SCHEDULE;
  const days = Array.isArray(s.days)
    ? [...new Set(s.days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort()
    : [...d.days];
  const limit = Number(s.tabLimit);
  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : d.enabled,
    days,
    start: parseHM(s.start) === null ? d.start : String(s.start).trim().padStart(5, '0'),
    end: parseHM(s.end) === null ? d.end : String(s.end).trim().padStart(5, '0'),
    tabLimit: Number.isInteger(limit) && limit >= 0 && limit <= 500 ? limit : d.tabLimit,
  };
}

/**
 * Is the schedule in effect at `date` (local time)?
 * start < end : that day, start ≤ time < end
 * start > end : overnight — from start on a chosen day until end the next morning
 * start = end : the whole of each chosen day
 */
export function isScheduleActive(schedule, date = new Date()) {
  if (!schedule || !schedule.enabled || !schedule.days || !schedule.days.length) return false;
  const start = parseHM(schedule.start);
  const end = parseHM(schedule.end);
  if (start === null || end === null) return false;
  const day = date.getDay();
  const mins = date.getHours() * 60 + date.getMinutes();
  if (start === end) return schedule.days.includes(day);
  if (start < end) return schedule.days.includes(day) && mins >= start && mins < end;
  if (mins >= start) return schedule.days.includes(day);
  return schedule.days.includes((day + 6) % 7) && mins < end;
}

/** The tab limit that applies right now. */
export function effectiveLimit(settings, date = new Date()) {
  return isScheduleActive(settings.schedule, date) ? settings.schedule.tabLimit : settings.tabLimit;
}

/** Quiet hours: no pop-up notifications between start and end (every day, may cross midnight). */
export function isQuietTime(quietHours, date = new Date()) {
  if (!quietHours || !quietHours.enabled) return false;
  return isScheduleActive({ enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: quietHours.start, end: quietHours.end }, date);
}
