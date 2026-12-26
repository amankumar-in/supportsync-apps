// The week under the calendar's bar on a phone: seven days to tap, the chosen one filled, today marked.
// Precedent: the week strip of Outlook's phone calendar. A day is chosen here and nowhere else in the bar.
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { addDays, dayName, dayNumber, daysFrom, longDate, startOfWeek, type Day } from './time';

export function WeekStrip({ date, today, weekStart, onPick }: { date: Day; today: Day; weekStart: number; onPick: (day: Day) => void }) {
  const first = startOfWeek(date, weekStart);
  return (
    <nav className="cal-week" aria-label="Days of this week">
      <Button type="text" icon={<LeftOutlined />} aria-label="Previous week" onClick={() => onPick(addDays(date, -7))} />
      <ol>
        {daysFrom(first, 7).map((day) => (
          <li key={day}>
            <button type="button" className={day === date ? 'is-chosen' : day === today ? 'is-today' : undefined} aria-current={day === date ? 'date' : undefined} aria-label={day === today ? `${longDate(day)}, today` : longDate(day)} onClick={() => onPick(day)}>
              <small aria-hidden>{dayName(day, true).slice(0, 1)}</small>
              <b aria-hidden>{dayNumber(day)}</b>
            </button>
          </li>
        ))}
      </ol>
      <Button type="text" icon={<RightOutlined />} aria-label="Next week" onClick={() => onPick(addDays(date, 7))} />
    </nav>
  );
}
