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
async function fetchIcs(url: string) {
  const hit = cache.get(url)
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.text
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Calendar said ${res.status}`)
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

  const win = familyWindow()
  const errors: string[] = []
  const events: unknown[] = []
  await Promise.all(calendars.map(async (cal, index) => {
    try {
      if (!/^https:\/\//.test(cal.url)) throw new Error('Calendar link must start with https://')
      const text = await fetchIcs(cal.url)
      for (const e of expandEvents(text, win.start, win.end)) events.push({ ...e, calendar: index })
    } catch (e) {
      errors.push(`${cal.name}: ${(e as Error).message}`)
    }
  }))

  return json({
    weekStart: win.weekStart,
    calendars: calendars.map(c => ({ name: c.name, color: c.color || '#60a5fa' })),
    events,
    errors,
  })
})
