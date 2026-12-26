import React, { createContext, useContext, useState, useEffect } from 'react';
import { ResidencyYear, isDayBlackedOut, type Doctor, type ShiftSchedule, type PublicHoliday } from '../models';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../firebase';
import { collection, doc, getDoc, getDocs, setDoc, deleteDoc, Timestamp, query, where } from 'firebase/firestore';

// One snapshot row for a doctor at a specific month/year.
export interface WorkloadSnapshotEntry {
  month: number;
  year: number;
  shiftsThisMonth: number;
  weekdayShiftsPrev: number;
  specialShiftsPrev: number;
  shiftsWeekend: number;
  shiftsWeekendPrev: number;
  shiftsWeekdayHoliday: number;
  shiftsWeekdayHolidayPrev: number;
  shiftsInLongHoliday3: number;
  shiftsInLongHoliday3Prev: number;
  shiftsInExtraLongHoliday: number;
  shiftsInExtraLongHolidayPrev: number;
  savedAt: Date;
}

// Payload passed in when saving a snapshot — one item per doctor.
export interface WorkloadSnapshotPayload {
  doctorId: string;
  doctorName: string;
  residencyYear: ResidencyYear;
  entry: Omit<WorkloadSnapshotEntry, 'savedAt'>;
}

interface DataStoreContextType {
  doctors: Doctor[];
  schedules: ShiftSchedule[];
  holidays: PublicHoliday[];
  addDoctor: (doctor: Doctor) => void;
  updateDoctor: (doctor: Doctor) => void;
  deleteDoctor: (id: string) => void;
  addHoliday: (holiday: PublicHoliday) => void;
  addHolidays: (items: PublicHoliday[]) => void;
  deleteHoliday: (id: string) => void;
  setHolidays: React.Dispatch<React.SetStateAction<PublicHoliday[]>>;
  generateSchedule: (month: number, year: number, selectedYears?: Set<ResidencyYear>) => ShiftSchedule;
  generateSchedulesBatch: (month: number, year: number, yearSet: Set<ResidencyYear>) => Promise<void>;
  deleteSchedule: (month: number, year: number) => void;
  deleteScheduleByYear: (month: number, year: number, residencyYear: ResidencyYear) => void;
  updateAssignment: (scheduleId: string, day: number, doctorId: string | null) => void;
  generateLineMessage: (monthSchedules: ShiftSchedule[], filterYears?: Set<ResidencyYear>) => string;
  generateCombinedCSV: (month: number, year: number) => string;
  saveWorkloadSnapshots: (payloads: WorkloadSnapshotPayload[]) => Promise<void>;
}

const DataStoreContext = createContext<DataStoreContextType | undefined>(undefined);

export const DataStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [schedules, setSchedules] = useState<ShiftSchedule[]>([]);
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);

  // ─── LOAD ────────────────────────────────────────────────────────────────────
  // On mount: fetch data from Firestore collections
  useEffect(() => {
    const loadData = async () => {
      try {
        const [doctorSnap, scheduleSnap, holidaySnap] = await Promise.all([
          getDocs(collection(db, "doctors")),
          getDocs(collection(db, "schedules")),
          getDocs(collection(db, "holidays")),
        ]);

        setDoctors(doctorSnap.docs.map(d => d.data() as Doctor));
        setSchedules(scheduleSnap.docs.map(d => {
          const s = d.data();
          return { ...s, createdAt: (s.createdAt as Timestamp).toDate() } as ShiftSchedule;
        }));
        setHolidays(holidaySnap.docs.map(d => {
          const h = d.data();
          return { ...h, date: (h.date as Timestamp).toDate() } as PublicHoliday;
        }));
      } catch (err) {
        console.error("❌ Firestore Load Error:", err);
      }
    };

    loadData();
  }, []);

  // ─── MUTATIONS (each writes to Firestore) ───────────────────────────────────

  const addDoctor = (doctor: Doctor) => {
    const next = [...doctors, doctor];
    setDoctors(next);
    setDoc(doc(db, "doctors", doctor.id), doctor).catch(err =>
      console.error("Error adding doctor:", err)
    );
  };

  const updateDoctor = (doctor: Doctor) => {
    const next = doctors.map(d => d.id === doctor.id ? doctor : d);
    setDoctors(next);
    setDoc(doc(db, "doctors", doctor.id), doctor).catch(err =>
      console.error("Error updating doctor:", err)
    );
  };

  const deleteDoctor = (id: string) => {
    const next = doctors.filter(d => d.id !== id);
    setDoctors(next);
    deleteDoc(doc(db, "doctors", id)).catch(err =>
      console.error("Error deleting doctor:", err)
    );

    // Unassign the deleted doctor from today onward. Otherwise those shifts keep
    // pointing at an ID that no longer resolves: the UI shows "No Doctor", the
    // exported text silently drops the day, and nobody gets re-assigned to it.
    // Past shifts are left intact as history.
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const changed: ShiftSchedule[] = [];
    const nextSchedules = schedules.map(s => {
      let touched = false;
      const assignments = s.assignments.map(a => {
        if (a.doctorId !== id) return a;
        if (new Date(s.year, s.month - 1, a.day).getTime() < today) return a;
        touched = true;
        return { ...a, doctorId: null, isManualOverride: false };
      });
      if (!touched) return s;
      const updated = { ...s, assignments };
      changed.push(updated);
      return updated;
    });
    if (changed.length > 0) {
      setSchedules(nextSchedules);
      changed.forEach(s => {
        setDoc(doc(db, "schedules", s.id), {
          ...s,
          createdAt: Timestamp.fromDate(s.createdAt),
        }).catch(err => console.error("Error clearing deleted doctor's shifts:", err));
      });
    }
  };

  const addHoliday = (holiday: PublicHoliday) => {
    const next = [...holidays, holiday];
    setHolidays(next);
    setDoc(doc(db, "holidays", holiday.id), {
      ...holiday,
      date: Timestamp.fromDate(holiday.date),
    }).catch(err => console.error("Error adding holiday:", err));
  };

  // Add several holidays in one state update (calling addHoliday in a loop would
  // drop all but the last from state, since each call sees the same `holidays`).
  const addHolidays = (items: PublicHoliday[]) => {
    if (items.length === 0) return;
    setHolidays(prev => [...prev, ...items]);
    items.forEach(holiday => {
      setDoc(doc(db, "holidays", holiday.id), {
        ...holiday,
        date: Timestamp.fromDate(holiday.date),
      }).catch(err => console.error("Error adding holiday:", err));
    });
  };

  const deleteHoliday = (id: string) => {
    const next = holidays.filter(h => h.id !== id);
    setHolidays(next);
    deleteDoc(doc(db, "holidays", id)).catch(err =>
      console.error("Error deleting holiday:", err)
    );
  };

  const setHolidaysWithSync = (updater: React.SetStateAction<PublicHoliday[]>) => {
    const next = typeof updater === 'function'
      ? (updater as (prev: PublicHoliday[]) => PublicHoliday[])(holidays)
      : updater;
    setHolidays(next);
    next.forEach(holiday => {
      setDoc(doc(db, "holidays", holiday.id), {
        ...holiday,
        date: Timestamp.fromDate(holiday.date),
      }).catch(err => console.error("Error syncing holidays:", err));
    });
  };

  const updateAssignment = (scheduleId: string, day: number, doctorId: string | null) => {
    const copy = [...schedules];
    const sIndex = copy.findIndex(s => s.id === scheduleId);
    if (sIndex < 0) return;

    const newSchedule = { ...copy[sIndex], assignments: [...copy[sIndex].assignments] };
    const aIndex = newSchedule.assignments.findIndex(a => a.day === day);
    if (aIndex < 0) return;

    newSchedule.assignments[aIndex] = {
      ...newSchedule.assignments[aIndex],
      doctorId,
      isManualOverride: true
    };

    copy[sIndex] = newSchedule;
    setSchedules(copy);
    setDoc(doc(db, "schedules", scheduleId), {
      ...newSchedule,
      createdAt: Timestamp.fromDate(newSchedule.createdAt),
    }).catch(err => console.error("Error updating assignment:", err));
  };

  // Pure builder — no state reads, takes explicit workingSchedules for correct batching
  const buildScheduleForYear = (
    month: number, year: number, ry: ResidencyYear,
    workingSchedules: ShiftSchedule[]
  ): ShiftSchedule => {
    const daysInMonth = new Date(year, month, 0).getDate();
    // Toggled-off doctors stay in the database but are left out of the pool.
    const eligibleDoctors = doctors.filter(d => d.residencyYear === ry && !d.inactive);
    const ryKey = String(ry);
    const dayNumber = (y: number, m: number, d: number) => Math.round(new Date(y, m - 1, d).getTime() / 86400000);

    // Length of the consecutive weekend/holiday "special day" block each day belongs to
    // (0 if it's a regular working day). A block of exactly 3 is a "long holiday"
    // (long3), more than 3 is "extra-long" (extraLong) — mirrors the block detection
    // used for the workload analytics in DoctorManagement.tsx.
    const blockLenCache = new Map<string, number[]>();
    const computeBlockLens = (y: number, m: number): number[] => {
      const dIM = new Date(y, m, 0).getDate();
      const lens = new Array(dIM + 1).fill(0);
      const isSpecialDay = (d: number) => {
        const dow = new Date(y, m - 1, d).getDay();
        if (dow === 0 || dow === 6) return true;
        return holidays.some(h => {
          const hd = new Date(h.date);
          return hd.getFullYear() === y && hd.getMonth() === m - 1 && hd.getDate() === d;
        });
      };
      let blkStart = -1;
      for (let d = 1; d <= dIM; d++) {
        if (isSpecialDay(d)) { if (blkStart === -1) blkStart = d; }
        else if (blkStart !== -1) {
          const len = d - blkStart;
          for (let x = blkStart; x < d; x++) lens[x] = len;
          blkStart = -1;
        }
      }
      if (blkStart !== -1) {
        const len = dIM - blkStart + 1;
        for (let x = blkStart; x <= dIM; x++) lens[x] = len;
      }
      return lens;
    };
    const getBlockLens = (y: number, m: number): number[] => {
      const key = `${y}-${m}`;
      if (!blockLenCache.has(key)) blockLenCache.set(key, computeBlockLens(y, m));
      return blockLenCache.get(key)!;
    };
    const curBlockLens = getBlockLens(year, month);

    // All prior schedules for THIS residency year, one per month (latest wins if
    // Firestore ever holds duplicates), oldest first.
    const priorByMonth = new Map<string, ShiftSchedule>();
    workingSchedules
      .filter(s =>
        [...s.selectedYears].sort().join(',') === ryKey &&
        (s.year < year || (s.year === year && s.month < month)))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .forEach(s => priorByMonth.set(`${s.year}-${s.month}`, s));
    const priorScheds = [...priorByMonth.values()].sort((a, b) => a.year - b.year || a.month - b.month);

    // Most recent day each doctor worked, as an absolute day number — lets us
    // enforce a minimum rest gap across month boundaries, not just "not yesterday".
    const lastShiftDay = new Map<string, number>();
    priorScheds.forEach(s => {
      s.assignments.forEach(a => {
        if (!a.doctorId) return;
        const serial = dayNumber(s.year, s.month, a.day);
        const prev = lastShiftDay.get(a.doctorId);
        if (prev === undefined || serial > prev) lastShiftDay.set(a.doctorId, serial);
      });
    });

    // Shift categories. Any public holiday counts as a holiday shift, the same as
    // Sat/Sun, whatever weekday it falls on — matching the workload analytics.
    // (Previously a weekday holiday was balanced as an ordinary weekday.)
    type Cat = 'wkday' | 'fri' | 'hol';
    const isHolidayDate = (y: number, m: number, d: number) =>
      holidays.some(h => {
        const hd = new Date(h.date);
        return hd.getFullYear() === y && hd.getMonth() === m - 1 && hd.getDate() === d;
      });
    const categoryOf = (y: number, m: number, d: number): Cat => {
      const dow = new Date(y, m - 1, d).getDay();
      if (dow === 0 || dow === 6 || isHolidayDate(y, m, d)) return 'hol';
      if (dow === 5) return 'fri';
      return 'wkday';
    };
    // Long-term balance buckets. Weekdays and Fridays are both ordinary workdays,
    // so their long-term balance is tracked together ('work'): otherwise a doctor
    // who covers many Fridays (because few others can) looks "behind on weekdays"
    // and gets loaded with even more. In-month balance still keeps them separate.
    type Bucket = Cat | 'work' | 'long3' | 'extraLong';
    const BUCKETS: Bucket[] = ['wkday', 'fri', 'hol', 'work', 'long3', 'extraLong'];
    const longTermBucket = (c: Cat): Bucket => (c === 'hol' ? 'hol' : 'work');

    // History from prior app schedules: shifts per bucket, and the number of
    // months each doctor actually took part in (had at least one shift). Counting
    // only those months means a newcomer, a re-added doctor, or someone off for a
    // whole month isn't treated as "owing" shifts for months they weren't there.
    const appCount = new Map<Bucket, Map<string, number>>();
    BUCKETS.forEach(b => appCount.set(b, new Map()));
    const monthsActive = new Map<string, number>();
    const bump = (map: Map<string, number>, id: string, by = 1) => map.set(id, (map.get(id) ?? 0) + by);
    priorScheds.forEach(s => {
      const lens = getBlockLens(s.year, s.month);
      const seen = new Set<string>();
      s.assignments.forEach(a => {
        if (!a.doctorId) return;
        seen.add(a.doctorId);
        const c = categoryOf(s.year, s.month, a.day);
        bump(appCount.get(c)!, a.doctorId);
        if (c !== 'hol') bump(appCount.get('work')!, a.doctorId);
        const len = lens[a.day] ?? 0;
        if (len === 3) bump(appCount.get('long3')!, a.doctorId);
        else if (len > 3) bump(appCount.get('extraLong')!, a.doctorId);
      });
      seen.forEach(id => bump(monthsActive, id));
    });

    // Paper-record baselines per bucket (undefined = not entered).
    const baselineOf = (d: (typeof eligibleDoctors)[0], b: Bucket): number | undefined => {
      const bl = d.baselines;
      if (!bl) return undefined;
      switch (b) {
        case 'work': return bl.weekdayPrev; // เวรวันธรรมดา covers Mon–Fri
        case 'hol':
          return bl.weekendPrev === undefined && bl.weekdayHolidayPrev === undefined
            ? undefined : (bl.weekendPrev ?? 0) + (bl.weekdayHolidayPrev ?? 0);
        case 'long3': return bl.longHoliday3Prev;
        case 'extraLong': return bl.extraLongHolidayPrev;
        default: return undefined;
      }
    };

    // Long-term deviation per doctor per bucket: how many shifts above (+) or
    // below (−) their fair share they are so far. Fair share = the group's average
    // shifts per active month × the months this doctor was active, plus how far
    // their paper baseline is from the group's average baseline. A doctor with no
    // history and no baseline sits at exactly 0 (the average), so they are never
    // loaded up with "catch-up" shifts.
    const deviation = new Map<Bucket, Map<string, number>>();
    BUCKETS.forEach(b => {
      const counts = appCount.get(b)!;
      // Friday fair share is measured only among doctors who can work Fridays —
      // otherwise everyone who can looks "above average" next to those who can't.
      const group = b === 'fri' ? eligibleDoctors.filter(d => !d.offDays.includes(5)) : eligibleDoctors;
      let totalShifts = 0, totalMonths = 0;
      group.forEach(d => {
        const ma = monthsActive.get(d.id) ?? 0;
        if (ma > 0) { totalShifts += counts.get(d.id) ?? 0; totalMonths += ma; }
      });
      const ratePerMonth = totalMonths > 0 ? totalShifts / totalMonths : 0;
      const bases = eligibleDoctors.map(d => baselineOf(d, b)).filter((v): v is number => v !== undefined);
      const baseMean = bases.length > 0 ? bases.reduce((x, y) => x + y, 0) / bases.length : 0;
      const devMap = new Map<string, number>();
      eligibleDoctors.forEach(d => {
        const ma = monthsActive.get(d.id) ?? 0;
        const appDev = ma > 0 ? (counts.get(d.id) ?? 0) - ratePerMonth * ma : 0;
        const base = baselineOf(d, b);
        const baseDev = base !== undefined ? base - baseMean : 0;
        devMap.set(d.id, appDev + baseDev);
      });
      deviation.set(b, devMap);
    });
    // How much past imbalance may shift this month's picks: rounded, and capped at
    // ±2 shifts per category per month so catching up is gradual, not a pile-on.
    const MAX_CARRY = 2;
    const carry = (b: Bucket, id: string) =>
      Math.round(Math.max(-MAX_CARRY, Math.min(MAX_CARRY, deviation.get(b)!.get(id) ?? 0)));

    // In-month counters — reset each month.
    const monthCount = new Map<Bucket, Map<string, number>>();
    BUCKETS.forEach(b => {
      const m = new Map<string, number>();
      eligibleDoctors.forEach(d => m.set(d.id, 0));
      monthCount.set(b, m);
    });
    // Total shifts this month per doctor — tie-breaker so a doctor low on every
    // category doesn't accumulate shifts across all of them in the same month.
    const totalShifts = new Map<string, number>();
    eligibleDoctors.forEach(d => totalShifts.set(d.id, 0));

    const assignments = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const dow = new Date(year, month - 1, day).getDay();
      const isWeekend = dow === 0 || dow === 6;
      const isWeekdayHoliday = !isWeekend && isHolidayDate(year, month, day);
      const cat = categoryOf(year, month, day);
      // On weekday public holidays, offDays don't apply (everyone can work the special day)
      const isAvailable = (d: (typeof eligibleDoctors)[0]) =>
        (isWeekdayHoliday || !d.offDays.includes(dow)) &&
        !d.blackoutPeriods.some(b => isDayBlackedOut(b, year, month, day));

      // Is today part of a 3+ day consecutive weekend/holiday block?
      const blockLen = curBlockLens[day] ?? 0;
      const blockBucket: 'long3' | 'extraLong' | null =
        blockLen === 3 ? 'long3' : blockLen > 3 ? 'extraLong' : null;

      const pickBest = (pool: (typeof eligibleDoctors)): (typeof eligibleDoctors)[0] | null => {
        if (pool.length === 0) return null;
        const lowest = (p: typeof pool, score: (d: (typeof pool)[0]) => number) => {
          const min = Math.min(...p.map(score));
          return p.filter(d => score(d) === min);
        };

        // 0) On long-holiday-block days, fewest block shifts this month plus
        //    carried-over block imbalance, so nobody gets stuck covering every
        //    Songkran/New Year while looking "balanced" on the other counters.
        if (blockBucket) {
          pool = lowest(pool, d => (monthCount.get(blockBucket)!.get(d.id) ?? 0) + carry(blockBucket, d.id));
          if (pool.length === 1) return pool[0];
        }

        // 1) Fewest shifts of THIS category this month, adjusted by carried-over
        //    long-term imbalance (holidays, or workdays = weekdays + Fridays).
        const ltb = longTermBucket(cat);
        let tied = lowest(pool, d => (monthCount.get(cat)!.get(d.id) ?? 0) + carry(ltb, d.id));
        if (tied.length === 1) return tied[0];

        // 2) Fewest TOTAL shifts this month (cross-category fairness)
        tied = lowest(tied, d => totalShifts.get(d.id) ?? 0);
        if (tied.length === 1) return tied[0];

        // 3) Exact (unrounded) long-term deviation
        tied = lowest(tied, d => deviation.get(ltb)!.get(d.id) ?? 0);
        if (tied.length === 1) return tied[0];

        // 4) Final tie-break: random
        return tied[Math.floor(Math.random() * tied.length)];
      };

      // Rest-gap cascade: prefer doctors rested ≥3 days, then ≥2, then anyone
      // available at all. Soft preference — never leaves a day vacant just to
      // enforce rest; only relaxes the gap when no better-rested doctor exists.
      const availableDoctors = eligibleDoctors.filter(isAvailable);
      const currentSerial = dayNumber(year, month, day);
      const withMinGap = (minGap: number) => availableDoctors.filter(d => {
        const last = lastShiftDay.get(d.id);
        return last === undefined || currentSerial - last >= minGap;
      });

      let selectedDoc: (typeof eligibleDoctors)[0] | null = null;
      if (cat === 'fri') {
        // Fridays: spread them evenly FIRST, then prefer rest. Running the ≥3-day
        // rest preference first let whoever happened to be rested win almost
        // every Friday (e.g. 21 vs 5 over six months between two Friday-capable
        // doctors). Back-to-back shifts are still avoided when possible.
        const base = withMinGap(2).length > 0 ? withMinGap(2) : availableDoctors;
        if (base.length > 0) {
          const friScore = (d: (typeof eligibleDoctors)[0]) =>
            (monthCount.get('fri')!.get(d.id) ?? 0) + carry('fri', d.id);
          const minFri = Math.min(...base.map(friScore));
          const fewestFri = base.filter(d => friScore(d) === minFri);
          const rested = fewestFri.filter(d => {
            const last = lastShiftDay.get(d.id);
            return last === undefined || currentSerial - last >= 3;
          });
          selectedDoc = pickBest(rested) ?? pickBest(fewestFri);
        }
      } else {
        selectedDoc = pickBest(withMinGap(3));
        if (!selectedDoc) selectedDoc = pickBest(withMinGap(2));
        if (!selectedDoc) selectedDoc = pickBest(availableDoctors);
      }

      assignments.push({ id: uuidv4(), day, doctorId: selectedDoc?.id ?? null, isManualOverride: false });
      if (selectedDoc) {
        bump(monthCount.get(cat)!, selectedDoc.id);
        if (cat !== 'hol') bump(monthCount.get('work')!, selectedDoc.id);
        if (blockBucket) bump(monthCount.get(blockBucket)!, selectedDoc.id);
        bump(totalShifts, selectedDoc.id);
        lastShiftDay.set(selectedDoc.id, currentSerial);
      }
    }

    return { id: uuidv4(), month, year, assignments, selectedYears: [ry], createdAt: new Date() };
  };

  // Batch generate — one setSchedules call for all years (fixes stale-closure bug)
  const generateSchedulesBatch = async (month: number, year: number, yearSet: Set<ResidencyYear>) => {
    // Query Firestore directly to catch any stale docs not in the in-memory state
    try {
      const q = query(
        collection(db, "schedules"),
        where("month", "==", month),
        where("year", "==", year)
      );
      const snap = await getDocs(q);
      await Promise.all(snap.docs.map(d => {
        const ryears: ResidencyYear[] = (d.data().selectedYears as ResidencyYear[]) || [];
        if (ryears.some(ry => yearSet.has(ry))) {
          return deleteDoc(doc(db, "schedules", d.id)).catch(console.error);
        }
        return Promise.resolve();
      }));
    } catch (err) {
      console.error("Error purging stale schedules from Firestore:", err);
    }

    // Remove matching entries from in-memory state as well
    const toDelete = schedules.filter(s =>
      s.month === month && s.year === year &&
      s.selectedYears.some(ry => yearSet.has(ry))
    );

    let working = schedules.filter(s => !toDelete.includes(s));
    const newSchedules: ShiftSchedule[] = [];

    Array.from(yearSet).sort().forEach(ry => {
      const schedule = buildScheduleForYear(month, year, ry, working);
      working.push(schedule);
      newSchedules.push(schedule);
    });

    setSchedules(working);
    newSchedules.forEach(schedule => {
      setDoc(doc(db, "schedules", schedule.id), {
        ...schedule,
        createdAt: Timestamp.fromDate(schedule.createdAt),
      }).catch(err => console.error("Error saving schedule:", err));
    });
  };

  // generateSchedule implementation (kept for single-year backward compat)
  const generateSchedule = (month: number, year: number, selectedYears?: Set<ResidencyYear>): ShiftSchedule => {
    const rySet = selectedYears || new Set(Object.values(ResidencyYear) as ResidencyYear[]);

    // Purge any existing schedule (in-memory + Firestore) whose residency
    // years overlap with what we're about to generate, so the same R-year
    // never ends up with two docs in the same month.
    const toDelete = schedules.filter(s =>
      s.month === month && s.year === year &&
      s.selectedYears.some(ry => rySet.has(ry))
    );
    toDelete.forEach(s => {
      deleteDoc(doc(db, "schedules", s.id)).catch(err => console.error("Error purging stale schedule:", err));
    });
    const filtered = schedules.filter(s => !toDelete.includes(s));

    const ry = Array.from(rySet)[0];
    const schedule = buildScheduleForYear(month, year, ry, filtered);
    schedule.selectedYears = Array.from(rySet);

    const nextSchedules = [...filtered, schedule];
    setSchedules(nextSchedules);
    setDoc(doc(db, "schedules", schedule.id), {
      ...schedule,
      createdAt: Timestamp.fromDate(schedule.createdAt),
    }).catch(err => console.error("Error generating schedule:", err));

    return schedule;
  };

  const deleteSchedule = (month: number, year: number) => {
    const toDelete = schedules.find(s => s.month === month && s.year === year);
    const next = schedules.filter(s => s.month !== month || s.year !== year);
    setSchedules(next);
    if (toDelete) {
      deleteDoc(doc(db, "schedules", toDelete.id)).catch(err =>
        console.error("Error deleting schedule:", err)
      );
    }
  };

  const deleteScheduleByYear = (month: number, year: number, residencyYear: ResidencyYear) => {
    const toDelete = schedules.find(s => {
      const isSameTime = s.month === month && s.year === year;
      const containsYear = s.selectedYears.includes(residencyYear);
      return isSameTime && containsYear;
    });
    const next = schedules.filter(s => {
      const isSameTime = s.month === month && s.year === year;
      const containsYear = s.selectedYears.includes(residencyYear);
      return !(isSameTime && containsYear);
    });
    setSchedules(next);
    if (toDelete) {
      deleteDoc(doc(db, "schedules", toDelete.id)).catch(err =>
        console.error("Error deleting schedule by year:", err)
      );
    }
  };

  const engMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const thaiDays = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];

  // Collapse duplicate schedules per residency year (latest createdAt wins).
  // Prevents the same doctor appearing twice in LINE/CSV exports when a
  // residency year has been regenerated and a stale doc still lingers.
  const dedupeSchedulesByYear = (monthSchedules: ShiftSchedule[]): ShiftSchedule[] => {
    const byYear = new Map<ResidencyYear, ShiftSchedule>();
    [...monthSchedules]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .forEach(s => s.selectedYears.forEach(ry => {
        if (!byYear.has(ry)) byYear.set(ry, s);
      }));
    return Array.from(new Set(byYear.values()));
  };

  const generateLineMessage = (monthSchedules: ShiftSchedule[], filterYears?: Set<ResidencyYear>): string => {
    if (monthSchedules.length === 0) return "";
    const first = monthSchedules[0];
    const lines = ["Shift Schedule", `${engMonths[first.month - 1]} ${first.year}`, "─────────────────────────"];

    const sortedScheds = dedupeSchedulesByYear(monthSchedules)
      .filter(s => !filterYears || s.selectedYears.some(ry => filterYears.has(ry)))
      .sort((a,b) => {
        const minA = Math.min(...a.selectedYears);
        const minB = Math.min(...b.selectedYears);
        return minA - minB;
      });

    const daysInMonth = new Date(first.year, first.month, 0).getDate();
    
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(first.year, first.month - 1, day);
      const dayName = thaiDays[date.getDay()];
      
      const dayAssignments = sortedScheds.map(s => {
        const a = s.assignments.find(as => as.day === day);
        const doc = doctors.find(d => d.id === a?.doctorId);
        if (!doc) return null;
        if (filterYears && !filterYears.has(doc.residencyYear)) return null;
        return `R${doc.residencyYear}-${doc.name.replace(/^(นพ\.|พญ\.)/, '')}`;
      }).filter(Boolean);

      if (dayAssignments.length > 0) {
        lines.push(`${day} ${engMonths[first.month - 1]} (${dayName}) - ${dayAssignments.join(', ')}`);
      }
    }
    return lines.join("\n");
  };

  // Append one snapshot entry per doctor to their workload_snapshots doc.
  // Each doctor gets one doc (id = doctorId) containing a `snapshots` array
  // that grows over time — historical archive, never overwritten.
  const saveWorkloadSnapshots = async (payloads: WorkloadSnapshotPayload[]) => {
    const savedAt = new Date();
    await Promise.all(payloads.map(async (p) => {
      const ref = doc(db, "workload_snapshots", p.doctorId);
      const existing = await getDoc(ref);
      const prevSnapshots: WorkloadSnapshotEntry[] = existing.exists()
        ? (existing.data().snapshots || []).map((s: WorkloadSnapshotEntry & { savedAt: Timestamp | Date }) => ({
            ...s,
            savedAt: s.savedAt instanceof Timestamp ? s.savedAt.toDate() : s.savedAt,
          }))
        : [];
      const newEntry: WorkloadSnapshotEntry = { ...p.entry, savedAt };
      await setDoc(ref, {
        doctorId: p.doctorId,
        doctorName: p.doctorName,
        residencyYear: p.residencyYear,
        snapshots: [...prevSnapshots, newEntry].map(s => ({
          ...s,
          savedAt: Timestamp.fromDate(s.savedAt),
        })),
      });
    }));
  };

  const generateCombinedCSV = (month: number, year: number): string => {
    const monthSchedules = dedupeSchedulesByYear(
      schedules.filter(s => s.month === month && s.year === year)
    );
    if (monthSchedules.length === 0) return "";
    const rows = ["Date,Day,Doctor,Residency,Type,Schedule Group"];
    monthSchedules.forEach(schedule => {
      const label = schedule.selectedYears.map(ry => `R${ry}`).join("+");
      schedule.assignments.forEach(a => {
        const date = new Date(schedule.year, schedule.month - 1, a.day);
        const dow = date.getDay();
        const type = (dow === 0 || dow === 6) ? "Holiday" : (dow === 5 ? "Friday" : "Weekday");
        const doc = doctors.find(d => d.id === a.doctorId);
        const name = doc ? doc.name : "Vacant";
        const ryear = doc ? `R${doc.residencyYear}` : "-";
        rows.push(`${a.day} ${engMonths[schedule.month - 1]} ${schedule.year},${thaiDays[dow]},${name},${ryear},${type},${label}`);
      });
    });
    return rows.join("\n");
  };

  return (
    <DataStoreContext.Provider value={{
      doctors, schedules, holidays,
      addDoctor, updateDoctor, deleteDoctor,
      addHoliday, addHolidays, deleteHoliday, setHolidays: setHolidaysWithSync,
      generateSchedule, generateSchedulesBatch, deleteSchedule, deleteScheduleByYear, updateAssignment,
      generateLineMessage, generateCombinedCSV, saveWorkloadSnapshots
    }}>
      {children}
    </DataStoreContext.Provider>
  );
};

export const useDataStore = () => {
  const ctx = useContext(DataStoreContext);
  if (!ctx) throw new Error("useDataStore must be used within DataStoreProvider");
  return ctx;
};
