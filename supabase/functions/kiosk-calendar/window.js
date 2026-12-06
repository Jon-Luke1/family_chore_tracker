// The weeks the kitchen calendar can show (this week first, weeks start on Sunday) in the family timezone.
export const TZ = 'America/New_York'

const dateInTz = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(date) // "2026-12-06"

// The instant when a calendar day ("2026-12-06") starts in the family timezone
export function dayStart(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  let guess = Date.UTC(y, m - 1, d, 5) // midnight if it is standard time (UTC-5)
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date(guess)))
  if (hour === 1) guess -= 3600e3 // daylight time (UTC-4): midnight is an hour earlier
  return new Date(guess)
}

const addDays = (dateStr, n) => {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

// { weekStart: "2026-12-06", start: Date, end: Date } where end is the start of the day after the last day
export function familyWindow(now = new Date(), weeks = 2) {
  const today = dateInTz(now)
  const [y, m, d] = today.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday
  const weekStart = addDays(today, -dow)
  return { weekStart, start: dayStart(weekStart), end: dayStart(addDays(weekStart, 7 * weeks)) }
}
