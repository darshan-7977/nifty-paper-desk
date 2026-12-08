'use strict';

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : null;
}

function checkDates(from, through, today, maxDays = Infinity) {
  const start = parseDay(from), end = parseDay(through);
  if (start == null || end == null) return 'Choose two valid dates.';
  if (from > through) return 'From must be on or before Through.';
  if (through > today) return 'Through cannot be in the future.';
  if ((end - start) / 86400000 + 1 > maxDays) return 'Choose no more than ' + maxDays + ' calendar days.';
  return '';
}

if (typeof module !== 'undefined') module.exports = { parseDay, checkDates };
