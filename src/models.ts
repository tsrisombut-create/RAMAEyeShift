export const DayOfWeek = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
} as const;
export type DayOfWeek = typeof DayOfWeek[keyof typeof DayOfWeek];

export const ResidencyYear = {
  year1: 1,
  year2: 2,
  year3: 3,
  year4: 4,
  year5: 5,
  year6: 6,
} as const;
export type ResidencyYear = typeof ResidencyYear[keyof typeof ResidencyYear];

export interface BlackoutPeriod {
  id: string; // UUID
  year?: number;  // calendar year; absent on legacy entries (treated as recurring every month)
  month?: number; // 1-12; absent on legacy entries
  startDay: number;
  endDay: number;
}

// A blackout period only blocks the specific year/month it was created for.
// Legacy entries saved before year/month existed have neither field and fall
// back to the old "blocks this day-of-month every month" behavior.
export function isDayBlackedOut(bp: BlackoutPeriod, year: number, month: number, day: number): boolean {
  if (bp.year !== undefined && bp.month !== undefined) {
    return bp.year === year && bp.month === month && day >= bp.startDay && day <= bp.endDay;
  }
  return day >= bp.startDay && day <= bp.endDay;
}

// Manually-entered historical cumulative counts used as the "prev" portion
// in the analytics table. Carried forward from paper records that pre-date the app.
export interface DoctorBaselines {
  weekdayPrev?: number;            // เวรวันธรรมดา (เดือนก่อน)
  weekendPrev?: number;            // หยุด (ส-อา)
  weekdayHolidayPrev?: number;     // หยุดธรรมดา
  longHoliday3Prev?: number;       // หยุดยาว (=3)
  extraLongHolidayPrev?: number;   // หยุดยาววว (>3)
}

export interface Doctor {
  id: string; // UUID
  name: string;
  residencyYear: ResidencyYear;
  offDays: number[]; // DayOfWeek raw values
  blackoutPeriods: BlackoutPeriod[];
  baselines?: DoctorBaselines;
  // Toggled off: kept in the database, but left out of the auto-scheduler pool.
  // Absent/false = active.
  inactive?: boolean;
}

export interface ShiftAssignment {
  id: string; // UUID
  day: number;
  doctorId: string | null;
  isManualOverride: boolean;
}

export interface ShiftSchedule {
  id: string; // UUID
  month: number;
  year: number;
  assignments: ShiftAssignment[];
  selectedYears: ResidencyYear[];
  createdAt: Date;
}

export interface PublicHoliday {
  id: string; // UUID
  date: Date;
  name: string;
}

// Logic Utilities
export const dayOfWeekShortname = (day: DayOfWeek | number): string => {
  return ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][day as number];
};

export const residencyYearShortName = (year: ResidencyYear): string => {
  return `R${year}`;
};

export const residencyYearBadgeColor = (year: ResidencyYear): string => {
  switch (year) {
    case ResidencyYear.year1: return '#126872';
    case ResidencyYear.year2: return '#0B877D';
    case ResidencyYear.year3: return '#18C29C';
    case ResidencyYear.year4: return '#88F9D4';
    case ResidencyYear.year5: return '#92C9F6';
    case ResidencyYear.year6: return '#2E99EE';
    default: return '#126872';
  }
};

export const getDoctorInitial = (name: string): string => {
  const prefixes = ["นพ.", "พญ.", "Dr.", "ดร.", "น.พ.", "พ.ญ.", "นายแพทย์", "แพทย์หญิง"];
  let cleanName = name.trim();
  for (const prefix of prefixes) {
    if (cleanName.startsWith(prefix)) {
      cleanName = cleanName.substring(prefix.length).trim();
    }
  }
  // Remove leading dots if any (e.g. if someone typed ".ฐานสิทธิ์")
  cleanName = cleanName.replace(/^[.\s]+/, "");
  return cleanName.charAt(0) || "?";
};
