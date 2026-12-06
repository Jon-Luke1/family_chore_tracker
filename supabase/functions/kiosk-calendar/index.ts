// Kitchen display calendar. Reads the family's Google Calendars through their "secret iCal address"
// links (kept in the KIOSK_CALENDARS secret, never in the app) and returns the events for this week
// and next. Only the signed-in kitchen account (or a parent) can call it.
//
// Secret format (set in Supabase -> Edge Functions -> Secrets, or `supabase secrets set`):
//   KIOSK_CALENDARS=[{"name":"Jon","color":"#2563eb","url":"https://calendar.google.com/calendar/ical/.../basic.ics"}]
import { createClient } from 'npm:@supabase/supabase-js@2'
import { expandEvents } from './events.js'
import { familyWindow } from './window.js'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

type Cal = { name: string; color?: string; url: string }

// Google asks nicely not to be hit constantly: keep each calendar's file for 10 minutes
const cache = new Map<string, { at: number; text: string }>()
const expandedCache = new Map<string, { at: number; events: unknown[] }>()
async function fetchIcs(url: string) {
  const hit = cache.get(url)
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.text
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Google said ${res.status}${res.status === 404 ? ' (the link is wrong or was reset)' : ''}`)
  const text = await res.text()
  cache.set(url, { at: Date.now(), text })
  return text
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  // Only the kitchen account or a parent
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  })
  const [kiosk, parent] = await Promise.all([supabase.rpc('is_kiosk'), supabase.rpc('is_parent')])
  if (!kiosk.data && !parent.data) return json({ error: 'Not allowed' }, 403)

  let calendars: Cal[] = []
  try {
    calendars = JSON.parse(Deno.env.get('KIOSK_CALENDARS') ?? '[]')
  } catch {
    return json({ error: 'KIOSK_CALENDARS is not valid JSON' }, 500)
  }

  // Eight weeks, so the board can scroll ahead without asking again
  const WEEKS = 8
  const win = familyWindow(new Date(), WEEKS)
  const errors: string[] = []
  const events: unknown[] = []
  await Promise.all(calendars.map(async (cal, index) => {
    try {
      // Be forgiving: trim stray spaces and accept the webcal:// form of the same link
      const url = String(cal.url ?? '').trim().replace(/^webcal:\/\//i, 'https://')
      if (!/^https:\/\//.test(url)) {
        throw new Error('the link must start with https:// (check the "url" value in the secret)')
      }
      if (!/\.ics(\?|$)/.test(url)) {
        throw new Error('that is not a calendar file link; it should end in .ics ("Secret address in iCal format")')
      }
      // Unpacking a calendar's events is the expensive part, so keep the result for a few minutes too
      const key = `${url}|${win.weekStart}`
      let expanded = expandedCache.get(key)
      if (!expanded || Date.now() - expanded.at > 10 * 60 * 1000) {
        const text = await fetchIcs(url)
        expanded = { at: Date.now(), events: expandEvents(text, win.start, win.end) }
        expandedCache.set(key, expanded)
      }
      for (const e of expanded.events) events.push({ ...e, calendar: index })
    } catch (e) {
      errors.push(`${cal.name}: ${(e as Error).message}`)
    }
  }))

  return json({
    weekStart: win.weekStart,
    weeks: WEEKS,
    calendars: calendars.map(c => ({ name: c.name, color: c.color || '#60a5fa' })),
    events,
    errors,
  })
})
