// Activity log -> CSV (opens in Excel / Google Sheets). Pure, unit-tested.

const COLUMNS = ['Time', 'Action', 'Type', 'Address', 'Site', 'Opened by', 'Reason'];

/** Quote a cell; neutralise text that a spreadsheet would run as a formula. */
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function localTime(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** entries: activity log entries; label(action) -> readable action name. Starts with a BOM for Excel. */
export function logToCsv(entries, label = (a) => a) {
  const rows = [COLUMNS.map(csvCell).join(',')];
  for (const e of entries || []) {
    rows.push(
      [Number.isFinite(e.t) ? localTime(e.t) : '', label(e.action), e.type, e.url, e.site, e.sourceSite, e.reason].map(csvCell).join(','),
    );
  }
  return '﻿' + rows.join('\r\n') + '\r\n';
}
