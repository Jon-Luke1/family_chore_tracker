// Turns a Google Calendar "secret iCal address" file into the events that fall inside a date range,
// including repeating events (and the exceptions to them). Plain JavaScript with no Deno specifics so
// it can be tested with Node too.
import ICAL from 'ical.js'

const MAX_PER_EVENT = 400 // safety stop for odd repeat rules

// Returns [{ title, location, allDay, start, end }]. Timed events use ISO strings (UTC); all-day events
// use dates ("2026-12-25") with an exclusive end, the way calendars store them.
export function expandEvents(icsText, rangeStart, rangeEnd) {
  const root = new ICAL.Component(ICAL.parse(icsText))
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    ICAL.TimezoneService.register(tz)
  }

  // Group the file's events by UID: one main event, plus any single occurrences that were changed
  const byUid = new Map()
  for (const comp of root.getAllSubcomponents('vevent')) {
    const ev = new ICAL.Event(comp)
    const group = byUid.get(ev.uid) || { main: null, exceptions: [] }
    if (ev.recurrenceId) group.exceptions.push(ev)
    else group.main = ev
    byUid.set(ev.uid, group)
  }

  const out = []
  const from = ICAL.Time.fromJSDate(rangeStart, true)
  const to = ICAL.Time.fromJSDate(rangeEnd, true)

  const push = (details) => {
    const start = details.startDate
    const end = details.endDate || start
    if (details.item?.component?.getFirstPropertyValue('status') === 'CANCELLED') return
    // Skip anything that ends before the range starts or starts after it ends
    if (end.compare(from) <= 0 || start.compare(to) >= 0) {
      if (!(start.isDate && start.compare(from) === 0)) return
    }
    out.push({
      title: details.summary ?? details.item?.summary ?? '(No title)',
      location: details.location ?? details.item?.location ?? '',
      allDay: Boolean(start.isDate),
      start: start.isDate ? start.toString() : start.toJSDate().toISOString(),
      end: end.isDate ? end.toString() : end.toJSDate().toISOString(),
    })
  }

  for (const { main, exceptions } of byUid.values()) {
    if (!main) {
      // Only a changed occurrence is in the file; show it as it is
      for (const ex of exceptions) push(ex.getOccurrenceDetails(ex.startDate))
      continue
    }
    if (main.component.getFirstPropertyValue('status') === 'CANCELLED') continue
    for (const ex of exceptions) main.relateException(ex)

    if (!main.isRecurring()) {
      push({ startDate: main.startDate, endDate: main.endDate, summary: main.summary, location: main.location, item: main })
      continue
    }
    const it = main.iterator()
    let next
    let count = 0
    while ((next = it.next()) && count++ < MAX_PER_EVENT) {
      if (next.compare(to) >= 0) break
      const occ = main.getOccurrenceDetails(next)
      // An occurrence can end after the range starts even if it began earlier
      if (occ.endDate.compare(from) <= 0) continue
      if (occ.item.component.getFirstPropertyValue('status') === 'CANCELLED') continue
      push(occ)
    }
  }

  out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title))
  return out
}
