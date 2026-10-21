import { useState, useRef, useEffect, useCallback } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import "./BlackoutCalendar.css";

export interface BlackoutDate {
  year: number;
  month: number; // 0-indexed, matches JS Date
  day: number;
}

interface BlackoutCalendarProps {
  selectedDays: BlackoutDate[];
  offDays: number[];
  onChange: (days: BlackoutDate[]) => void;
}

export function BlackoutCalendar({ selectedDays, offDays, onChange }: BlackoutCalendarProps) {
  // Open on the month/year of the first saved blackout date, so editing an
  // existing doctor shows the date they actually picked instead of today's month.
  const [displayMonth, setDisplayMonth] = useState(() => selectedDays[0]?.month ?? new Date().getMonth());
  const [displayYear, setDisplayYear] = useState(() => selectedDays[0]?.year ?? new Date().getFullYear());

  const daysInMonth = (month: number, year: number) => {
    return new Date(year, month + 1, 0).getDate();
  };

  const firstDayOfMonth = (month: number, year: number) => {
    return new Date(year, month, 1).getDay();
  };

  // Refs mirror the latest props/state so the window-level drag listeners
  // (set up once per drag) always act on current data instead of a stale closure.
  const selectedDaysRef = useRef(selectedDays);
  selectedDaysRef.current = selectedDays;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const displayMonthRef = useRef(displayMonth);
  displayMonthRef.current = displayMonth;
  const displayYearRef = useRef(displayYear);
  displayYearRef.current = displayYear;

  const [isDragging, setIsDragging] = useState(false);
  const dragModeRef = useRef<"add" | "remove">("add");

  const applyDrag = useCallback((day: number, mode: "add" | "remove") => {
    const year = displayYearRef.current;
    const month = displayMonthRef.current;
    const matches = (d: BlackoutDate) => d.year === year && d.month === month && d.day === day;
    const current = selectedDaysRef.current;
    const isSelected = current.some(matches);
    if (mode === "add" && !isSelected) {
      onChangeRef.current([...current, { year, month, day }]);
    } else if (mode === "remove" && isSelected) {
      onChangeRef.current(current.filter(d => !matches(d)));
    }
  }, []);

  const handleDayPointerDown = (day: number) => {
    const matches = (d: BlackoutDate) => d.year === displayYear && d.month === displayMonth && d.day === day;
    dragModeRef.current = selectedDays.some(matches) ? "remove" : "add";
    setIsDragging(true);
    applyDrag(day, dragModeRef.current);
  };

  useEffect(() => {
    if (!isDragging) return;

    const handlePointerMove = (e: PointerEvent) => {
      const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const dayAttr = target?.closest<HTMLElement>("[data-blackout-day]")?.dataset.blackoutDay;
      if (dayAttr) applyDrag(Number(dayAttr), dragModeRef.current);
    };
    const stopDragging = () => setIsDragging(false);

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopDragging);
    window.addEventListener("pointercancel", stopDragging);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopDragging);
      window.removeEventListener("pointercancel", stopDragging);
    };
  }, [isDragging, applyDrag]);

  const handlePrevMonth = () => {
    if (displayMonth === 0) {
      setDisplayMonth(11);
      setDisplayYear(displayYear - 1);
    } else {
      setDisplayMonth(displayMonth - 1);
    }
  };

  const handleNextMonth = () => {
    if (displayMonth === 11) {
      setDisplayMonth(0);
      setDisplayYear(displayYear + 1);
    } else {
      setDisplayMonth(displayMonth + 1);
    }
  };

  const monthName = new Date(displayYear, displayMonth, 1).toLocaleString("default", {
    month: "long",
    year: "numeric",
  });

  const numDays = daysInMonth(displayMonth, displayYear);
  const firstDay = firstDayOfMonth(displayMonth, displayYear);
  const days: (number | null)[] = Array(firstDay).fill(null).concat(Array.from({ length: numDays }, (_, i) => i + 1));

  const sortedSelected = [...selectedDays].sort((a, b) =>
    a.year - b.year || a.month - b.month || a.day - b.day
  );

  return (
    <div className="blackout-calendar">
      <div className="calendar-header">
        <button onClick={handlePrevMonth} className="nav-btn">
          <ChevronLeft size={20} />
        </button>
        <h3>{monthName}</h3>
        <button onClick={handleNextMonth} className="nav-btn">
          <ChevronRight size={20} />
        </button>
      </div>

      <div className="calendar-grid">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(day => (
          <div key={day} className="day-header">
            {day}
          </div>
        ))}

        {days.map((day, idx) => {
          const isOffDay = day !== null && offDays.includes(new Date(displayYear, displayMonth, day).getDay());
          const isSelected = day !== null && selectedDays.some(
            d => d.year === displayYear && d.month === displayMonth && d.day === day
          );

          return (
            <div
              key={idx}
              data-blackout-day={day ?? undefined}
              className={`day-cell ${!day ? "empty" : ""} ${isOffDay ? "off-day" : ""} ${isSelected ? "selected" : ""}`}
              onPointerDown={() => day && handleDayPointerDown(day)}
            >
              {day}
            </div>
          );
        })}
      </div>

      {sortedSelected.length > 0 && (
        <div className="selected-dates">
          {sortedSelected.map((d, idx) => {
            const label = new Date(d.year, d.month, d.day).toLocaleDateString("default", {
              month: "short",
              day: "numeric",
              year: "numeric",
            });
            return (
              <span key={idx} className="selected-date-chip">
                {label}
                <button
                  type="button"
                  className="selected-date-remove"
                  onClick={() => onChange(selectedDays.filter(sd => sd !== d))}
                  aria-label={`Remove ${label}`}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
