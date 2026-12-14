import React from 'react';
import type { QueueSlot } from '../../../../services/brandEngineApi';
import { dayLabel, formatLabel, pillFor, pillarLabel } from './queueView';

/**
 * This week (BE2.2): seven rows, Monday to Sunday, each with that day's slots (two on the default
 * grid). Tapping a slot opens its full card under the grid. A day with no slot says so rather than
 * hiding, so a gap in the plan is visible.
 */

interface Props {
  weekStart: string;
  today: string;
  slots: QueueSlot[];
  sentBack: Set<string>;
  selected: string | null;
  onSelect: (slotId: string) => void;
}

export default function WeekGrid({ weekStart, today, slots, sentBack, selected, onSelect }: Props) {
  const days = Array.from({ length: 7 }, (_, i) => shiftWeekDays(weekStart, i));
  return (
    <div className="be-week" data-testid="week-grid">
      {days.map((date) => {
        const daySlots = slots.filter((s) => s.local_date === date);
        return (
          <div key={date} className={`be-day${date === today ? ' be-today' : ''}`} data-testid={`week-day-${date}`}>
            <div className="be-d">{dayLabel(date)}</div>
            <div className="be-cells">
              {daySlots.length === 0 && <div className="be-cell be-none small text-secondary">Nothing planned</div>}
              {daySlots.map((s) => (
                <button key={s.id} type="button" className={`be-cell text-start${selected === s.id ? ' be-sel' : ''}${s.state === 'open' ? ' be-open' : ''}`}
                  aria-pressed={selected === s.id} data-testid={`week-slot-${s.id}`} onClick={() => onSelect(s.id)}>
                  <span className="d-block fw-semibold text-truncate">{s.item?.title ?? pillarLabel(s.pillar)}</span>
                  <small className="d-block text-secondary text-truncate">{formatLabel(s.format)} · {pillFor(s, sentBack.has(s.id)).text}</small>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** weekStart + n days as YYYY-MM-DD (calendar math in UTC, no zone involved). */
function shiftWeekDays(weekStart: string, n: number): string {
  const [y, m, d] = weekStart.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
