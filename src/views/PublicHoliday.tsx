import { useState } from 'react';
import { useDataStore } from '../store/DataStore';
import { v4 as uuidv4 } from 'uuid';
import type { PublicHoliday } from '../models';
import { Calendar, Trash2, CalendarOff, ChevronLeft, ChevronRight } from 'lucide-react';

export default function PublicHolidayView() {
  const { holidays, addHoliday, addHolidays, deleteHoliday } = useDataStore();
  const [selectedDate, setSelectedDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  });
  const [holidayName, setHolidayName] = useState('');

  // ─── Import official Thai holidays from Google ──────────────────────────────
  // Tries the live Google Calendar API first (needs the Calendar API allowed on
  // the Firebase browser key); falls back to the snapshot bundled at build time
  // (public/thai-holidays.json, refreshed on every deploy). Only official days
  // off (วันหยุดนักขัตฤกษ์, incl. substitution days) are imported, not observances.
  // One year drives the whole page: the list, the count, and what Import fetches.
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear());
  const [importState, setImportState] = useState<{ busy: boolean; message: string | null }>({ busy: false, message: null });

  const fetchThaiHolidays = async (year: number): Promise<{ items: { date: string; name: string }[]; source: string }> => {
    const calId = encodeURIComponent('th.th#holiday@group.v.calendar.google.com');
    const key = import.meta.env.VITE_FIREBASE_API_KEY;
    try {
      const url = `https://www.googleapis.com/calendar/v3/calendars/${calId}/events?key=${key}` +
        `&timeMin=${year}-01-01T00:00:00Z&timeMax=${year + 1}-01-01T00:00:00Z&singleEvents=true&maxResults=250` +
        `&fields=items(summary,description,start,end)`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as { items?: { summary?: string; description?: string; start?: { date?: string }; end?: { date?: string } }[] };
      const items: { date: string; name: string }[] = [];
      (data.items ?? []).forEach(ev => {
        if (!ev.start?.date || !(ev.description ?? '').startsWith('วันหยุดนักขัตฤกษ์')) return;
        const name = (ev.summary ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
        // All-day events: end date is exclusive. Expand multi-day events into single days.
        const startMs = Date.parse(ev.start.date + 'T00:00:00Z');
        const endMs = ev.end?.date ? Date.parse(ev.end.date + 'T00:00:00Z') : startMs + 86400000;
        for (let t = startMs; t < Math.max(endMs, startMs + 86400000); t += 86400000) {
          items.push({ date: new Date(t).toISOString().slice(0, 10), name });
        }
      });
      return { items, source: 'Google Calendar (live)' };
    } catch (err) {
      console.warn('Live Google Calendar unavailable, using bundled snapshot:', err);
      const res = await fetch(`${import.meta.env.BASE_URL}thai-holidays.json`);
      const data = await res.json() as { fetchedAt: string; holidays: { date: string; name: string }[] };
      return {
        items: data.holidays.filter(h => h.date.startsWith(`${year}-`)),
        source: `Google Calendar snapshot from ${new Date(data.fetchedAt).toLocaleDateString()}`,
      };
    }
  };

  const handleImport = async () => {
    setImportState({ busy: true, message: null });
    try {
      const { items, source } = await fetchThaiHolidays(viewYear);
      const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const existing = new Set(holidays.map(h => ymd(new Date(h.date))));
      const toAdd = items.filter(h => !existing.has(h.date));
      if (items.length === 0) {
        setImportState({ busy: false, message: `No official holidays found for ${viewYear} (${source}).` });
        return;
      }
      if (toAdd.length === 0) {
        setImportState({ busy: false, message: `All ${items.length} official ${viewYear} holidays are already in the list (${source}).` });
        return;
      }
      const preview = toAdd.map(h => `• ${h.date}  ${h.name}`).join('\n');
      if (!window.confirm(`Add ${toAdd.length} official Thai holidays for ${viewYear}?\nSource: ${source}\n\n${preview}\n\nExisting holidays are kept; dates already in the list are skipped.`)) {
        setImportState({ busy: false, message: null });
        return;
      }
      addHolidays(toAdd.map(h => {
        const [y, m, d] = h.date.split('-').map(Number);
        return { id: uuidv4(), date: new Date(y, m - 1, d), name: h.name };
      }));
      setImportState({ busy: false, message: `Added ${toAdd.length} holidays for ${viewYear} (${source}).` });
    } catch (err) {
      console.error('Holiday import failed:', err);
      setImportState({ busy: false, message: 'Could not load holidays. Check your connection and try again.' });
    }
  };

  const handleAddHoliday = () => {
    if (!holidayName) return;
    const [y, m, d] = selectedDate.split('-');
    addHoliday({
      id: uuidv4(),
      date: new Date(Number(y), Number(m) - 1, Number(d)),
      name: holidayName
    });
    setViewYear(Number(y)); // show the year the holiday was added to
    setHolidayName('');
  };

  const yearNavBtn: React.CSSProperties = {
    width: '28px', height: '28px', borderRadius: '8px', border: 'none', background: 'rgba(128,128,128,0.18)',
    color: 'var(--text-main)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
  };

  const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  // Only the selected year, grouped by month
  const yearHolidays = holidays.filter(h => new Date(h.date).getFullYear() === viewYear);
  const groupedHolidays = yearHolidays.reduce((acc, h) => {
    const d = new Date(h.date);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (!acc[key]) acc[key] = { month: d.getMonth(), year: d.getFullYear(), items: [] };
    acc[key].items.push(h);
    return acc;
  }, {} as Record<string, { month: number, year: number, items: PublicHoliday[] }>);

  const sortedGroups = Object.values(groupedHolidays).sort((a, b) => {
    if (a.year !== b.year) return a.year - b.year;
    return a.month - b.month;
  });

  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', padding: '24px 16px 60px' }}>
      
      {/* Header */}
      <div style={{ marginBottom: '24px' }}>
        <h1 style={{ fontSize: '28px', fontWeight: 'bold', margin: '0 0 4px' }}>Public Holidays</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '14px', margin: 0 }}>Import official Thai holidays or add special days</p>
      </div>

      {/* Summary Card */}
      <div style={{ 
        display: 'flex', alignItems: 'center', background: 'rgba(231, 76, 60, 0.1)', 
        padding: '16px', borderRadius: '14px', marginBottom: '24px' 
      }}>
        <div style={{ flexShrink: 0, marginRight: '16px', display: 'flex' }}>
           <Calendar color="#E74C3C" size={28} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '2px' }}>
            <button onClick={() => { setViewYear(y => y - 1); setImportState({ busy: false, message: null }); }} disabled={importState.busy} aria-label="Previous year" style={yearNavBtn}>
              <ChevronLeft size={18} />
            </button>
            <span style={{ fontSize: '20px', fontWeight: 'bold', color: 'var(--text-main)', minWidth: '52px', textAlign: 'center' }}>{viewYear}</span>
            <button onClick={() => { setViewYear(y => y + 1); setImportState({ busy: false, message: null }); }} disabled={importState.busy} aria-label="Next year" style={yearNavBtn}>
              <ChevronRight size={18} />
            </button>
          </div>
          <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>{yearHolidays.length} holidays</div>
        </div>
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <button onClick={handleImport} disabled={importState.busy} style={{
            background: '#2E5BFF', color: 'white', padding: '7px 12px', borderRadius: '8px',
            fontWeight: '500', fontSize: '13px', border: 'none', cursor: importState.busy ? 'default' : 'pointer',
            opacity: importState.busy ? 0.6 : 1, whiteSpace: 'nowrap'
          }}>
            {importState.busy ? 'Loading…' : `Import ${viewYear}`}
          </button>
        </div>
      </div>

      {importState.message && (
        <div style={{ marginTop: '-12px', marginBottom: '24px', fontSize: '13px', color: 'var(--text-muted)' }}>
          {importState.message}
        </div>
      )}

      {/* Add Special Holiday */}
      <div style={{ marginBottom: '32px' }}>
        <h2 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '12px' }}>Add special holiday</h2>
        
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
          <label style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Date</label>
          <input 
            type="date" 
            value={selectedDate}
            onChange={e => setSelectedDate(e.target.value)}
            style={{ padding: '12px', borderRadius: '12px', background: 'var(--bg-card)', border: 'none', fontSize: '15px', color: 'var(--text-main)', outline: 'none' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
          <label style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Holiday Name</label>
          <input 
            placeholder="E.g. Substitute Holiday" 
            value={holidayName} 
            onChange={e => setHolidayName(e.target.value)}
            style={{ padding: '12px', borderRadius: '10px', background: 'var(--bg-card)', border: 'none', fontSize: '15px', color: 'var(--text-main)', outline: 'none' }}
          />
        </div>

        <button 
          onClick={handleAddHoliday} 
          disabled={!holidayName}
          style={{
            background: holidayName ? '#2E5BFF' : 'gray', color: 'white', 
            width: '100%', padding: '12px', borderRadius: '10px',
            fontSize: '15px', fontWeight: '600', border: 'none', cursor: holidayName ? 'pointer' : 'default'
          }}
        >
          Add Holiday
        </button>
      </div>

      {/* Holiday List */}
      <div>
        {sortedGroups.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px' }}>
            <div style={{ display: 'flex', justifyContent: 'center', opacity: 0.5, marginBottom: '12px' }}>
               <CalendarOff size={40} color="var(--text-muted)" strokeWidth={1.5} />
            </div>
            <div style={{ fontSize: '15px', color: 'var(--text-muted)' }}>No holidays for {viewYear}</div>
            <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '4px' }}>Press "Import {viewYear}" to load the official Thai holidays.</div>
          </div>
        ) : (
          sortedGroups.map(group => {
            // Sort items within month by date
            group.items.sort((a,b) => new Date(a.date).getTime() - new Date(b.date).getTime());
            return (
              <div key={`${group.year}-${group.month}`} style={{ marginBottom: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '14px', fontWeight: '600', color: '#2E5BFF' }}>
                    {monthNames[group.month]} {group.year}
                  </span>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    {group.items.length} {group.items.length === 1 ? 'day' : 'days'}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {group.items.map(holiday => {
                    const d = new Date(holiday.date);
                    return (
                      <div key={holiday.id} style={{
                        display: 'flex', alignItems: 'center', background: 'var(--bg-card)', 
                        padding: '10px 16px', borderRadius: '12px', gap: '12px',
                        boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
                      }}>
                        <div style={{
                          width: '36px', height: '36px', borderRadius: '50%', background: 'rgba(231, 76, 60, 0.12)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          color: '#E74C3C', fontWeight: 'bold', fontSize: '14px', flexShrink: 0
                        }}>
                          {d.getDate()}
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: '14px', fontWeight: '500', color: 'var(--text-main)' }}>{holiday.name}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                            {d.getDate()} {monthNames[d.getMonth()]} {d.getFullYear()}
                          </div>
                        </div>
                        <button onClick={() => deleteHoliday(holiday.id)} style={{
                          background: 'rgba(231, 76, 60, 0.08)', color: '#E74C3C', border: 'none', 
                          width: '30px', height: '30px', borderRadius: '6px', cursor: 'pointer',
                          display: 'flex', alignItems: 'center', justifyContent: 'center'
                        }}>
                          <Trash2 size={13} strokeWidth={2.5} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  );
}
