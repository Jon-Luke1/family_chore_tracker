// Lays the events from the kiosk-calendar function out as 14 days (this week, then next).
// Dates are "YYYY-MM-DD" in the family timezone.
const TZ = 'America/New_York'
const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso))
const addDays = (dateStr, n) => {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
const clock = (iso) => {
  // "3p", "3:30p": short enough for a narrow day box
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(new Date(iso))
  const get = (t) => parts.find(p => p.type === t)?.value
  return `${get('hour')}${get('minute') === '00' ? '' : ':' + get('minute')}${get('dayPeriod').toLowerCase()[0]}`
}

// data: { weekStart, calendars: [{name,color}], events: [...] }; now: a Date
// Returns `count` days (14 by default): { date, day (1-31), weekday ('Sun'), isToday, isPast, events: [{ title, time, allDay, color }] }
export function buildDays(data, now = new Date(), count = 14) {
  const today = dayOf(now)
  const days = Array.from({ length: count }, (_, i) => {
    const date = addDays(data.weekStart, i)
    const dt = new Date(`${date}T12:00:00Z`)
    return {
      date,
      day: dt.getUTCDate(),
      weekday: dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      isToday: date === today,
      isPast: date < today,
      events: [],
    }
  })
  const index = Object.fromEntries(days.map((d, i) => [d.date, i]))

  for (const e of data.events) {
    const color = data.calendars[e.calendar]?.color || '#60a5fa'
    if (e.allDay) {
      // All-day events show on every day they cover (the end date is not included)
      for (let date = e.start; date < e.end; date = addDays(date, 1)) {
        if (date in index) days[index[date]].events.push({ title: e.title, time: '', allDay: true, color })
      }
    } else {
      const date = dayOf(e.start)
      if (date in index) days[index[date]].events.push({ title: e.title, time: clock(e.start), allDay: false, color, at: e.start })
    }
  }
  for (const d of days) {
    // All-day first, then by time
    d.events.sort((a, b) => (b.allDay - a.allDay) || (a.at || '').localeCompare(b.at || '') || a.title.localeCompare(b.title))
  }
  return days
}
