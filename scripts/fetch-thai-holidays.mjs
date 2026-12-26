// Downloads Google's public "Holidays in Thailand" calendar and writes the
// official days off (วันหยุดนักขัตฤกษ์, including substitution days) to
// public/thai-holidays.json, which is bundled with the site.
//
// Runs automatically before every build (npm "prebuild"). The browser can't
// read Google's .ics feed directly (no CORS), so this snapshot is the fallback
// the Holidays page uses when the live Google Calendar API isn't reachable.
// If the download fails, the existing file is kept and the build continues.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ICS_URL =
  'https://calendar.google.com/calendar/ical/th.th%23holiday%40group.v.calendar.google.com/public/basic.ics';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'thai-holidays.json');
const PUBLIC_HOLIDAY_MARK = 'วันหยุดนักขัตฤกษ์';

function parseIcs(text) {
  // Unfold continuation lines (RFC 5545: CRLF followed by a space or tab)
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const events = [];
  for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const field = (key) => {
      const m = block.match(new RegExp(`^${key}(?:;[^:]*)?:(.*)$`, 'm'));
      return m ? m[1].trim() : '';
    };
    const start = field('DTSTART');
    const end = field('DTEND');
    const summary = field('SUMMARY').replace(/[​-‍﻿]/g, '').trim();
    const description = field('DESCRIPTION').replace(/\\n/g, '\n').replace(/\\,/g, ',');
    if (!/^\d{8}/.test(start) || !description.startsWith(PUBLIC_HOLIDAY_MARK)) continue;

    // All-day events: DTEND is exclusive. Expand multi-day events into single days.
    const toDate = (s) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)));
    const first = toDate(start);
    const last = /^\d{8}/.test(end) ? new Date(toDate(end).getTime() - 86400000) : first;
    for (let d = first; d <= last; d = new Date(d.getTime() + 86400000)) {
      events.push({ date: d.toISOString().slice(0, 10), name: summary });
    }
  }
  const seen = new Set();
  return events
    .filter(e => (seen.has(e.date + e.name) ? false : seen.add(e.date + e.name)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

try {
  const res = await fetch(ICS_URL, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const holidays = parseIcs(await res.text());
  if (holidays.length === 0) throw new Error('no public holidays found in feed');
  // Only rewrite when the list itself changed, so builds don't leave a
  // timestamp-only diff in git. fetchedAt = when the list last changed.
  const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).holidays : null;
  if (JSON.stringify(previous) === JSON.stringify(holidays)) {
    console.log(`thai-holidays: unchanged (${holidays.length} days)`);
  } else {
    writeFileSync(OUT, JSON.stringify({ source: 'google-calendar-ics', fetchedAt: new Date().toISOString(), holidays }, null, 2) + '\n');
    console.log(`thai-holidays: wrote ${holidays.length} days (${holidays[0].date} … ${holidays.at(-1).date})`);
  }
} catch (err) {
  const kept = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).holidays?.length ?? 0 : 0;
  console.warn(`thai-holidays: download failed (${err.message}); keeping existing file (${kept} days)`);
}
