// Turns a Google Calendar "secret iCal address" file into the events that fall inside a date range,
// including repeating events (and the exceptions to them). Plain JavaScript with no Deno specifics so
// it can be tested with Node too.
import ICAL from 'ical.js'

const MAX_PER_EVENT = 3000 // safety stop for odd repeat rules

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '') // "20261206"

// Google calendars keep their whole history, which can be thousands of events. Parsing all of that
// is slow, and Edge Functions only get a couple of seconds, so before the real parsing this throws
// away (with cheap text matching) every event that cannot touch the date range.
export function prefilterIcs(icsText, rangeStart, rangeEnd) {
  const text = icsText.replace(/\r?\n[ \t]/g, '') // unfold long lines
  const lo = ymd(new Date(rangeStart.getTime() - 2 * 86400e3)) // a little slack for time zones
  const hi = ymd(new Date(rangeEnd.getTime() + 2 * 86400e3))
  const field = (block, name) => {
    const m = block.match(new RegExp(`^${name}(?:;[^:\\r\\n]*)?:([^\\r\\n]*)`, 'm'))
    return m ? m[1].trim() : ''
  }
  const day = (value) => (/^\d{8}/.test(value) ? value.slice(0, 8) : '')

  const kept = []
  const rest = text.replace(/BEGIN:VEVENT[\s\S]*?END:VEVENT\r?\n?/g, (block) => {
    const start = day(field(block, 'DTSTART'))
    const end = day(field(block, 'DTEND')) || start
    const recurId = day(field(block, 'RECURRENCE-ID'))
    const rule = field(block, 'RRULE')
    if (!start) return ''
    if (recurId) {
      // A changed occurrence matters if it was moved into, out of, or within the range
      if ((recurId >= lo && recurId <= hi) || (start <= hi && end >= lo)) kept.push(block)
    } else if (rule || /^RDATE/m.test(block)) {
      const until = day((rule.match(/UNTIL=([0-9TZ]+)/) || [])[1] || '')
      if (start <= hi && !(until && until < lo)) kept.push(block)
    } else if (start <= hi && end >= lo) {
      kept.push(block)
    }
    return ''
  })
  // `rest` still holds the calendar header and time zone definitions; put it back together
  return rest.replace(/END:VCALENDAR\s*$/, '') + kept.join('') + 'END:VCALENDAR\r\n'
}

// A repeating event that started years ago would be counted out one occurrence at a time. For plain
// daily and weekly rules, jump the start forward by whole repeat periods so the pattern is unchanged
// but counting begins just before the range.
function skipAhead(ev, from) {
  const rule = ev.component.getFirstPropertyValue('rrule')
  if (!rule || rule.count || (rule.freq !== 'DAILY' && rule.freq !== 'WEEKLY')) return
  const periodDays = (rule.freq === 'DAILY' ? 1 : 7) * (rule.interval || 1)
  const start = ev.startDate
  const daysBefore = Math.floor((from.toUnixTime() - start.toUnixTime()) / 86400)
  const shift = (Math.floor(daysBefore / periodDays) - 2) * periodDays
  if (shift <= 0) return
  const newStart = start.clone()
  newStart.adjust(shift, 0, 0, 0)
  if (ev.component.hasProperty('dtend')) {
    const newEnd = ev.endDate.clone()
    newEnd.adjust(shift, 0, 0, 0)
    ev.startDate = newStart
    ev.endDate = newEnd
  } else {
    ev.startDate = newStart
  }
}

// Returns [{ title, location, allDay, start, end }]. Timed events use ISO strings (UTC); all-day events
// use dates ("2026-12-25") with an exclusive end, the way calendars store them.
export function expandEvents(icsText, rangeStart, rangeEnd) {
  const root = new ICAL.Component(ICAL.parse(prefilterIcs(icsText, rangeStart, rangeEnd)))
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
    skipAhead(main, from)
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
