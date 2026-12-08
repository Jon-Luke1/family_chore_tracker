import { useState, useEffect, useCallback, useRef, useLayoutEffect } from 'react'
import { supabase } from '../lib/supabase'
import { boardFor, sortForBoard } from '../lib/kiosk'
import { CHORE_KINDS } from '../lib/choreKinds'
import Avatar from './Avatar'
import PetSprite from './PetSprite'
import { petMood } from '../lib/petArt'
import { CATEGORY, MOOD_TEXT, formatSpan, describeEffects } from '../lib/pets'
import { buildDays } from '../lib/calendar'
import { fetchWeather, fetchForecast, RADAR_URL, RADAR_NAME, PLACE } from '../lib/weather'

// The kitchen TV (about 20 inches, 1280x720, read from a couple of feet away). The whole screen is
// a fixed 1280x720 stage that is scaled to fit whatever the TV reports, so nothing ever scrolls:
//   left third   one chore panel per child (Elliott on top, Emerson below: alphabetical)
//   the rest     a landscape photo, the clock, and a spot for the family calendar
// Open it with ?kiosk at the end of the site's address. It signs in as the limited kitchen
// account (supabase/kiosk.sql). Works with a keyboard (Tab / arrow keys / Enter) or a mouse.
const STAGE_W = 1280
const STAGE_H = 720
const LEFT_W = 380 // a bit under a third
const REFRESH_MS = 30000
const RELOAD_MS = 6 * 60 * 60 * 1000 // reload now and then so the TV picks up new versions of the app
const PHOTO_MS = 10 * 60 * 1000 // new landscape every 10 minutes
const WEATHER_MS = 15 * 60 * 1000
const RADAR_OPEN_MS = 3 * 60 * 1000 // the radar closes itself after a few minutes
const PET_OPEN_MS = 2 * 60 * 1000 // the pet window closes itself after 2 minutes without a key press
const CARE_ORDER = ['food', 'treat', 'toy', 'groom', 'bed']
const CALENDAR_MS = 15 * 60 * 1000
const CAL_RESET_MS = 60 * 1000 // the calendar goes back to this week after a minute without a key press
const MAX_EVENTS = 5 // events shown in one day box

// Public-domain (CC0) landscapes, see public/kiosk-backgrounds/CREDITS.md
const PHOTOS = ['beach', 'snowy-peaks', 'misty-ridges', 'mountain-lake', 'sunset-tree', 'dawn-mist', 'autumn-lake']
  .map(name => `${import.meta.env.BASE_URL}kiosk-backgrounds/${name}.jpg`)

const KIND_ICON = { goal: CHORE_KINDS.goal.icon, challenge: CHORE_KINDS.challenge.icon }

function KioskLogin({ onDone }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const { data, error: loginError } = await supabase.auth.signInWithPassword({ email, password })
    if (loginError) {
      setError(loginError.message)
      setBusy(false)
      return
    }
    const { data: profile } = await supabase.from('profiles').select('role').eq('id', data.user.id).single()
    if (profile?.role !== 'kiosk' && profile?.role !== 'parent') {
      await supabase.auth.signOut()
      setError('That is not the kitchen display account.')
      setBusy(false)
      return
    }
    onDone()
  }

  return (
    <div className="min-h-screen bg-forest-800 flex items-center justify-center p-6">
      <form onSubmit={submit} className="bg-white rounded-3xl p-8 w-full max-w-xl space-y-4">
        <h1 className="text-3xl font-bold text-forest-800 text-center">📺 Set up the kitchen display</h1>
        <p className="text-gray-500 text-center">Sign in once with the kitchen account. This screen stays signed in.</p>
        {error && <div className="bg-red-50 text-red-600 p-3 rounded-xl">{error}</div>}
        <input
          type="email" value={email} onChange={e => setEmail(e.target.value)} required autoFocus
          placeholder="Kitchen account email" autoComplete="username"
          className="w-full px-5 py-3 text-xl border rounded-2xl focus:outline-none focus:ring-4 focus:ring-sun-500"
        />
        <input
          type="password" value={password} onChange={e => setPassword(e.target.value)} required
          placeholder="Password" autoComplete="current-password"
          className="w-full px-5 py-3 text-xl border rounded-2xl focus:outline-none focus:ring-4 focus:ring-sun-500"
        />
        <button
          type="submit" disabled={busy}
          className="w-full py-3 text-xl font-semibold bg-sage-600 text-white rounded-full focus:outline-none focus:ring-4 focus:ring-sun-500 disabled:opacity-50"
        >
          {busy ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}

// Scales the fixed 1280x720 stage to fit the screen (black bars if it isn't exactly 16:9)
function Stage({ children, onKeyDown }) {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const scale = Math.min(size.w / STAGE_W, size.h / STAGE_H)
  return (
    <div className="fixed inset-0 bg-black overflow-hidden" onKeyDown={onKeyDown}>
      <div
        className="absolute overflow-hidden text-white"
        style={{
          width: STAGE_W, height: STAGE_H,
          left: (size.w - STAGE_W * scale) / 2, top: (size.h - STAGE_H * scale) / 2,
          transform: `scale(${scale})`, transformOrigin: 'top left',
        }}
      >
        {children}
      </div>
    </div>
  )
}

// Two layers that cross-fade whenever the photo changes
function Backdrop() {
  const start = Math.floor(Date.now() / PHOTO_MS) % PHOTOS.length
  const [index, setIndex] = useState(start)
  useEffect(() => {
    const t = setInterval(() => setIndex(i => (i + 1) % PHOTOS.length), PHOTO_MS)
    return () => clearInterval(t)
  }, [])
  useEffect(() => { new Image().src = PHOTOS[(index + 1) % PHOTOS.length] }, [index]) // load the next one early
  return (
    <>
      {PHOTOS.map((src, i) => (
        <div
          key={src}
          className="absolute inset-0 bg-cover bg-center transition-opacity duration-[2000ms]"
          style={{ backgroundImage: `url(${src})`, opacity: i === index ? 1 : 0 }}
        />
      ))}
      {/* Darken the left third so the chore panels stand out, and the top for the clock */}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgba(0,0,0,0.45) 0, rgba(0,0,0,0.3) 380px, rgba(0,0,0,0.05) 660px)' }} />
      <div className="absolute inset-x-0 top-0 h-40" style={{ background: 'linear-gradient(rgba(0,0,0,0.5), rgba(0,0,0,0))' }} />
    </>
  )
}

function Clock() {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="absolute right-6 top-4 text-right" style={{ textShadow: '0 2px 8px rgba(0,0,0,0.7)' }}>
      <p className="text-7xl font-bold tabular-nums leading-none">
        {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
      </p>
      <p className="text-3xl font-semibold mt-1">
        {now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
      </p>
    </div>
  )
}

// Today's weather, to the left of the clock. It is a button: select it to open the radar.
function WeatherWidget({ weather, failed, onOpen }) {
  return (
    <button
      data-zone="weather"
      data-weather
      onClick={onOpen}
      className="absolute flex items-center gap-4 rounded-2xl px-4 py-2 text-left focus:outline-none focus:ring-4 focus:ring-sun-500"
      style={{ left: LEFT_W + 24, top: 16, height: 104, background: 'rgba(0,0,0,0.35)', textShadow: '0 2px 8px rgba(0,0,0,0.7)' }}
      aria-label="Weather. Select to see the radar."
    >
      {weather ? (
        <>
          <span className="text-6xl leading-none">{weather.icon}</span>
          <span className="text-7xl font-bold tabular-nums leading-none">{weather.temp}°</span>
          <span className="flex flex-col gap-0.5">
            <span className="text-2xl font-semibold leading-tight">{weather.text}</span>
            <span className="text-xl leading-tight">H {weather.high}° · L {weather.low}°{weather.rain >= 30 ? ` · ☔ ${weather.rain}%` : ''}</span>
            <span className="text-base text-white/80 leading-tight">{PLACE.name} · 📡 radar</span>
          </span>
        </>
      ) : (
        <span className="text-2xl font-semibold">{failed ? '🌡️ Weather unavailable' : 'Loading weather...'}</span>
      )}
    </button>
  )
}

// The radar loop, on top of the calendar area until it's closed.
// Up or down switches between the radar and the 7 day forecast.
function RadarOverlay({ onClose }) {
  const closeRef = useRef(null)
  const [stamp] = useState(() => Math.floor(Date.now() / (5 * 60 * 1000))) // a fresh picture every 5 minutes
  const [view, setView] = useState('radar') // 'radar' | 'forecast'
  const [forecast, setForecast] = useState(null)
  const [forecastFailed, setForecastFailed] = useState(false)
  useEffect(() => {
    closeRef.current?.focus()
    const t = setTimeout(onClose, RADAR_OPEN_MS)
    return () => clearTimeout(t)
  }, [onClose])
  useEffect(() => {
    let alive = true
    fetchForecast()
      .then(f => { if (alive) setForecast(f) })
      .catch(() => { if (alive) setForecastFailed(true) })
    return () => { alive = false }
  }, [])
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      e.preventDefault()
      setView(v => (v === 'radar' ? 'forecast' : 'radar'))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <section
      className="absolute rounded-3xl overflow-hidden flex flex-col z-20"
      style={{ left: LEFT_W + 24, right: 24, top: 140, bottom: 24, background: '#0b0f10' }}
    >
      <header className="flex items-center justify-between px-6 pt-3 pb-2">
        <h2 className="text-3xl font-bold">
          {view === 'radar' ? `📡 Radar · ${RADAR_NAME}` : `📅 7 day forecast · ${PLACE.name}`}
          <span className="ml-4 text-xl font-normal text-white/60">↑↓ {view === 'radar' ? 'forecast' : 'radar'}</span>
        </h2>
        <button
          ref={closeRef}
          onClick={onClose}
          className="h-11 px-6 text-2xl font-bold bg-white text-gray-900 rounded-full focus:outline-none focus:ring-4 focus:ring-sun-500"
        >
          Close ✕
        </button>
      </header>
      <div className="flex-1 min-h-0 flex items-center justify-center pb-3">
        {view === 'radar' ? (
          <img src={`${RADAR_URL}?t=${stamp}`} alt="Weather radar loop" className="max-h-full max-w-full object-contain" />
        ) : forecast ? (
          <ForecastList days={forecast} />
        ) : (
          <p className="text-2xl font-semibold">{forecastFailed ? '🌡️ Forecast unavailable' : 'Loading forecast...'}</p>
        )}
      </div>
    </section>
  )
}

// Seven rows: day, icon, words, rain chance, high and low
function ForecastList({ days }) {
  return (
    <ul className="w-full h-full flex flex-col px-6 gap-2">
      {days.map((d, i) => {
        const name = i === 0 ? 'Today' : new Date(`${d.date}T12:00:00`).toLocaleDateString([], { weekday: 'long' })
        return (
          <li key={d.date} className="flex-1 min-h-0 flex items-center gap-5 rounded-2xl bg-white/10 px-5">
            <span className="w-44 text-3xl font-bold">{name}</span>
            <span className="text-5xl leading-none">{d.icon}</span>
            <span className="flex-1 text-2xl font-semibold">{d.text}</span>
            <span className="w-28 text-2xl text-sky-300">{d.rain >= 20 ? `☔ ${d.rain}%` : ''}</span>
            <span className="w-40 text-right text-3xl font-bold tabular-nums">{d.high}° <span className="text-white/60 font-semibold">{d.low}°</span></span>
          </li>
        )
      })}
    </ul>
  )
}

// A little box for one day in the two-week calendar
function DayBox({ day }) {
  const extra = day.events.length > MAX_EVENTS ? day.events.length - (MAX_EVENTS - 1) : 0
  const shown = extra ? day.events.slice(0, MAX_EVENTS - 1) : day.events
  return (
    <div
      className={`min-w-0 min-h-0 overflow-hidden rounded-lg px-1.5 py-1 ${day.isToday ? 'border-2 border-sun-400 bg-white/20' : 'border border-white/15 bg-white/5'} ${day.isPast ? 'opacity-50' : ''}`}
    >
      <p className="flex items-baseline gap-1 leading-none mb-1">
        <span className="text-base font-semibold text-white/80">{day.weekday}</span>
        <span className={`text-2xl font-bold ${day.isToday ? 'text-sun-300' : ''}`}>{day.day}</span>
      </p>
      <div className="flex flex-col gap-1">
        {shown.map((e, i) => (
          <p key={i} className="text-[15px] leading-tight pl-1.5 line-clamp-2" style={{ borderLeft: `4px solid ${e.color}` }}>
            {e.time && <span className="font-semibold text-white/80">{e.time} </span>}{e.title}
          </p>
        ))}
        {extra > 0 && <p className="text-[15px] font-semibold text-sun-300">+{extra} more</p>}
      </div>
    </div>
  )
}

// The family calendar: this week on the top row, next week below
function CalendarPanel({ calendar, failed, offset, onMove, onReset }) {
  const weeks = calendar?.weeks || 2
  const maxOffset = Math.max(0, weeks - 2)
  const all = calendar && calendar.calendars.length > 0 ? buildDays(calendar, new Date(), weeks * 7) : null
  const days = all ? all.slice(offset * 7, offset * 7 + 14) : null
  const label = days
    ? `${shortDate(days[0].date)} – ${shortDate(days[days.length - 1].date)}`
    : ''

  // Up and down move the calendar a week at a time; Enter or Escape goes back to this week
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); onMove(1, maxOffset) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); onMove(-1, maxOffset) }
    else if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') { e.preventDefault(); onReset() }
  }

  return (
    <section
      tabIndex={0}
      data-zone="calendar"
      onKeyDown={onKeyDown}
      className="group absolute rounded-3xl overflow-hidden flex flex-col focus:outline-none focus:ring-4 focus:ring-sun-400"
      style={{ left: LEFT_W + 24, right: 24, top: 140, bottom: 24, background: 'rgba(0,0,0,0.42)', textShadow: '0 1px 6px rgba(0,0,0,0.6)' }}
    >
      <h2 className="px-5 pt-3 pb-1 text-3xl font-bold flex items-baseline gap-3">
        📅 Family calendar
        {days && <span className="text-xl font-semibold text-white/80">{label}</span>}
        {offset > 0 && <span className="text-lg font-semibold text-sun-300">(not this week)</span>}
        {failed && <span className="text-lg font-medium text-sun-300">(can&apos;t refresh right now)</span>}
        {days && maxOffset > 0 && (
          <span className="ml-auto hidden group-focus:inline text-lg font-semibold text-sun-300">▲ ▼ change week</span>
        )}
      </h2>
      {calendar?.errors?.length > 0 && (
        <p className="mx-4 mb-1 px-3 py-1 rounded-lg bg-red-900/70 text-base font-semibold">
          ⚠️ {calendar.errors.join(' · ')}
        </p>
      )}
      {days ? (
        <div className="flex-1 min-h-0 grid grid-cols-7 grid-rows-2 gap-1.5 px-3 pb-3">
          {days.map(day => <DayBox key={day.date} day={day} />)}
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center text-center px-6 text-2xl text-white/80">
          {calendar ? 'No calendars are connected yet.' : failed ? 'The calendar isn\'t connected yet.' : 'Loading the calendar...'}
        </div>
      )}
    </section>
  )
}

// "Dec 13" from "2026-12-13"
const shortDate = (dateStr) =>
  new Date(`${dateStr}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

// One line of text that shrinks (down to a minimum) until it fits the space it has
function FitText({ text, max = 17, min = 13, className = '' }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      let size = max
      el.style.fontSize = `${size}px`
      while (el.scrollWidth > el.clientWidth && size > min) {
        size -= 0.5
        el.style.fontSize = `${size}px`
      }
    }
    fit()
    document.fonts?.ready.then(fit) // the page font may arrive after the first draw
  }, [text, max, min])
  return <p ref={ref} className={`whitespace-nowrap overflow-hidden text-ellipsis ${className}`}>{text}</p>
}

// A tiny pet with a small badge when it needs something
const PET_BADGE = { hungry: '🍖', dirty: '🫧', sleepy: '💤', sad: '💔', sick: '🤒', dead: '😇' }
function PetBadge({ pet, size = 30 }) {
  const mood = petMood(pet)
  const badge = PET_BADGE[mood]
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }} title={`${pet.name}: ${mood}`}>
      <PetSprite
        species={pet.species_id} mood={mood} collar={pet.collar} head={pet.head} face={pet.face}
        level={pet.level} size={size}
      />
      {badge && <span className="absolute -right-1 -bottom-1 leading-none" style={{ fontSize: size >= 28 ? 12 : 10 }}>{badge}</span>}
    </span>
  )
}

// One of the four needs, as a wide bar
function KioskStat({ icon, label, value }) {
  const v = Math.round(value)
  const color = v >= 60 ? 'bg-sage-500' : v >= 30 ? 'bg-sun-500' : 'bg-red-500'
  return (
    <div>
      <div className="flex justify-between text-base font-semibold mb-0.5">
        <span>{icon} {label}</span>
        <span className="tabular-nums">{v}%</span>
      </div>
      <div className="h-3 rounded-full bg-white/20 overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-500 ${color}`} style={{ width: `${v}%` }} />
      </div>
    </div>
  )
}

// Looking after one pet from the board, on top of the calendar until it's closed. Uses what is
// already in that child's bag (no shopping here). Arrow keys pick an action, Enter uses it, Escape closes.
function PetCareOverlay({ child, pet, items, tier, shop, tokens, busy, onUse, onCuddle, onBuy, onClose }) {
  const boxRef = useRef(null)
  const [view, setView] = useState('care') // 'care' | 'shop'
  const timer = useRef(null)
  const mood = petMood(pet)
  const dead = mood === 'dead'

  // Close by itself after a while without a key press
  const poke = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(onClose, PET_OPEN_MS)
  }, [onClose])
  useEffect(() => { poke(); return () => clearTimeout(timer.current) }, [poke])

  // Keep the keyboard inside this window (also after a used-up item's button disappears)
  useEffect(() => {
    if (!boxRef.current?.contains(document.activeElement)) boxRef.current?.querySelector('[data-action]')?.focus()
  })

  // Only food and treats made for this kind of pet; one button per item, in shop order
  const usable = items
    .filter(i => i.for_tier == null || i.for_tier === tier)
    .sort((a, b) => CARE_ORDER.indexOf(a.category) - CARE_ORDER.indexOf(b.category))
  // The shop: care items for this kind of pet, with how many are already in the bag
  const have = Object.fromEntries(items.map(i => [i.id, i.qty]))
  const forSale = shop.filter(i => i.for_tier == null || i.for_tier === tier)
  const cuddleWait = pet.cuddle_ready_at ? new Date(pet.cuddle_ready_at).getTime() - Date.now() : 0

  const onKeyDown = (e) => {
    poke()
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
    const step = e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const buttons = [...boxRef.current.querySelectorAll('[data-action]')]
    const here = buttons.indexOf(document.activeElement)
    buttons[(here + step + buttons.length) % buttons.length]?.focus()
  }

  const focusRing = 'focus:outline-none focus:border-sun-400 focus:bg-white/25 disabled:opacity-40'
  const actionClass = `flex items-center gap-1.5 rounded-xl border-2 border-white/25 bg-black/30 px-2.5 py-1 text-base font-semibold [text-shadow:none] ${focusRing}`
  const chipClass = `min-h-0! flex items-center gap-1 rounded-lg border-2 border-white/25 bg-black/30 px-2 py-px text-sm font-semibold [text-shadow:none] ${focusRing}`

  return (
    <section
      ref={boxRef}
      onKeyDown={onKeyDown}
      className="absolute rounded-3xl overflow-hidden flex flex-col z-20 text-white"
      style={{ left: LEFT_W + 24, right: 24, top: 140, bottom: 24, background: 'rgba(0,0,0,0.55)', textShadow: '0 1px 6px rgba(0,0,0,0.6)' }}
    >
      <header className="flex items-center justify-between px-6 pt-4">
        <h2 className="text-3xl font-bold">🐾 {child.name}&apos;s {pet.name} <span className="text-xl font-semibold text-sun-300">· level {pet.level}</span></h2>
        <div className="flex items-center gap-2">
          <span className="mr-2 text-xl font-bold text-sun-300 tabular-nums">🐾 {tokens}</span>
          {!dead && (
            <button data-action onClick={() => setView(v => (v === 'care' ? 'shop' : 'care'))} className={actionClass}>
              {view === 'care' ? '🛒 Shop' : '🎒 Care'}
            </button>
          )}
          <button data-action onClick={onClose} className={actionClass}>Close ✕</button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex gap-6 px-6 pt-1 pb-3">
        <div className="w-60 shrink-0 flex flex-col items-center">
          <PetSprite species={pet.species_id} mood={mood} collar={pet.collar} head={pet.head} face={pet.face} level={pet.level} size={150} />
          <p className="mt-1 text-lg font-semibold text-center leading-tight">{(MOOD_TEXT[mood] || MOOD_TEXT.content)(pet.name)}</p>
          {!dead && (
            <div className="w-full mt-3 flex flex-col gap-2">
              <KioskStat icon="🍗" label="Food" value={pet.fullness} />
              <KioskStat icon="💖" label="Love" value={pet.love} />
              <KioskStat icon="🫧" label="Clean" value={pet.clean} />
              <KioskStat icon="💤" label="Rest" value={pet.rest} />
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0 flex flex-col gap-2">
          {dead ? (
            <p className="text-2xl">{pet.name} can be brought back from the pet page on a phone or tablet.</p>
          ) : (
            <>
              {pet.critical_since && (
                <p className="rounded-xl bg-red-500/80 px-3 py-1.5 text-base font-semibold">
                  ⚠️ Very sick! Fill the empty bars within {formatSpan(new Date(pet.dies_at).getTime() - Date.now())}.
                </p>
              )}
              {view === 'shop' ? (
              <div className="flex-1 min-h-0 overflow-y-auto kiosk-scroll flex flex-col gap-1 pt-1">
                {CARE_ORDER.map(cat => {
                  const group = forSale.filter(i => i.category === cat)
                  if (group.length === 0) return null
                  return (
                    <div key={cat} className="flex items-start gap-2">
                      <span className="w-24 shrink-0 pt-0.5 text-sm font-semibold text-white/70 whitespace-nowrap">{CATEGORY[cat].icon} {CATEGORY[cat].label}</span>
                      <div className="flex-1 min-w-0 flex flex-wrap gap-1">
                        {group.map(item => {
                          const owned = have[item.id] || 0
                          const done = !CATEGORY[cat].consumable && owned > 0
                          const dim = done || item.cost > tokens
                          return (
                            <button
                              key={item.id} data-action
                              onClick={() => { poke(); onBuy(item) }}
                              disabled={busy}
                              title={describeEffects(item)}
                              className={`${chipClass} ${dim ? 'opacity-50' : ''}`}
                            >
                              <span>{item.emoji}</span>
                              <span>{item.name}</span>
                              {done
                                ? <span className="text-xs text-white/70">✓ have it</span>
                                : <span className="text-xs text-sun-300">🐾{item.cost}{owned > 0 ? ` · have ${owned}` : ''}</span>}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
              ) : (
              <div className="flex-1 min-h-0 overflow-y-auto kiosk-scroll flex flex-col gap-1 pt-1">
                <div className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-sm font-semibold text-white/70">💖 Love</span>
                  <button data-action onClick={() => { poke(); onCuddle() }} disabled={busy} className={chipClass}>
                    🥰 Cuddle{cuddleWait > 0 && <span className="text-xs text-white/60">({Math.ceil(cuddleWait / 60000)} min)</span>}
                  </button>
                </div>
                {CARE_ORDER.map(cat => {
                  const group = usable.filter(i => i.category === cat)
                  if (group.length === 0) return null
                  return (
                    <div key={cat} className="flex items-start gap-2">
                      <span className="w-20 shrink-0 pt-0.5 text-sm font-semibold text-white/70">{CATEGORY[cat].icon} {CATEGORY[cat].verb}</span>
                      <div className="flex-1 min-w-0 flex flex-wrap gap-1">
                        {group.map(item => (
                          <button key={item.id} data-action onClick={() => { poke(); onUse(item) }} disabled={busy} className={chipClass}>
                            <span>{item.emoji}</span>
                            <span>{item.name}</span>
                            {CATEGORY[cat].consumable && <span className="text-xs text-sun-300">×{item.qty}</span>}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })}
                {usable.length === 0 && (
                  <p className="text-base text-white/70">The bag is empty. Buy food and toys in the pet shop on a phone.</p>
                )}
              </div>
              )}
            </>
          )}
          <p className="text-base text-white/60">◀ ▶ choose · Enter use · Esc close</p>
        </div>
      </div>
    </section>
  )
}

// Shows a "more below" hint when a list can scroll further down
function useMoreBelow(ref, deps) {
  const [more, setMore] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const check = () => setMore(el.scrollHeight - el.clientHeight - el.scrollTop > 6)
    check()
    el.addEventListener('scroll', check)
    const obs = new ResizeObserver(check)
    obs.observe(el)
    return () => { el.removeEventListener('scroll', check); obs.disconnect() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return more
}

function ChildPanel({ child, items, pets, busyKey, onDone, onOpenPet }) {
  const list = sortForBoard(items)
  const ready = list.filter(i => i.state === 'ready')
  // Up and down move through the pets (in the header) and then the chores. It starts on the first chore.
  const stops = pets.length + ready.length
  const [sel, setSel] = useState(null)
  const selIdx = Math.max(0, Math.min(sel ?? (ready.length ? pets.length : 0), stops - 1))
  const selPet = selIdx < pets.length ? pets[selIdx] : null
  const selId = selPet ? null : ready[selIdx - pets.length]?.chore.id
  const scroller = useRef(null)
  const more = useMoreBelow(scroller, [list.length])

  // Keep the selected chore in view
  useEffect(() => {
    scroller.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selId, list.length])

  // Up and down pick a pet or a chore; Enter opens the pet or marks the chore done. Left, right and Tab move between windows (see the board).
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(selIdx + 1, stops - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(selIdx - 1, 0)) }
    else if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      if (selPet) { e.preventDefault(); onOpenPet(child, selPet) }
      else if (selId) { e.preventDefault(); onDone(child, ready[selIdx - pets.length].chore) }
    }
  }

  return (
    <section
      tabIndex={0}
      data-zone="child"
      data-child={child.id}
      onKeyDown={onKeyDown}
      className="group flex-1 min-h-0 rounded-2xl p-3 flex flex-col text-white focus:outline-none focus-within:ring-4 focus-within:ring-sun-400"
      style={{ background: 'rgba(0,0,0,0.45)', textShadow: '0 1px 6px rgba(0,0,0,0.6)' }}
    >
      <header className="flex items-center gap-3 mb-2">
        <Avatar childId={child.id} name={child.name} size={40} />
        <h2 className="text-2xl font-bold leading-none shrink-0">{child.name}</h2>
        {pets.length > 0 && (
          <span className="flex items-center min-w-0">
            {pets.map((p, i) => (
              <button
                key={p.id}
                tabIndex={-1}
                onClick={() => { setSel(i); onOpenPet(child, p) }}
                className={`rounded-full p-0.5 border-2 ${
                  selPet?.id === p.id ? 'border-transparent group-focus-within:border-sun-400 group-focus-within:bg-white/25' : 'border-transparent'
                }`}
              >
                <PetBadge pet={p} size={pets.length <= 2 ? 30 : pets.length <= 4 ? 26 : 22} />
              </button>
            ))}
          </span>
        )}
        <span className="ml-auto text-lg font-semibold text-sun-300 whitespace-nowrap">
          {ready.length > 0 ? `${ready.length} to do` : 'All done! 🎉'}
        </span>
      </header>

      <div className="relative flex-1 min-h-0">
        <div ref={scroller} className="kiosk-scroll h-full overflow-y-auto pr-1 flex flex-col gap-1.5">
          {list.map(({ chore, state }) => {
            const key = `${child.id}:${chore.id}`
            const icon = KIND_ICON[chore.kind]
            const isSel = state === 'ready' && chore.id === selId
            return (
              <div
                key={key}
                data-selected={isSel}
                className={`h-[48px] shrink-0 flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 pl-2.5 pr-2 ${
                  isSel ? 'group-focus-within:border-sun-400 group-focus-within:bg-white/25' : ''
                }`}
              >
                <div className="flex-1 min-w-0">
                  <FitText text={icon ? `${icon} ${chore.name}` : chore.name} className="font-semibold leading-tight" />
                  <p className="text-xs leading-none mt-0.5 text-sun-300">+{chore.token_reward} tokens</p>
                </div>
                {state === 'ready' ? (
                  <button
                    tabIndex={-1}
                    onClick={() => { setSel(pets.length + ready.findIndex(r => r.chore.id === chore.id)); onDone(child, chore) }}
                    disabled={busyKey === key}
                    className="shrink-0 h-7 px-2.5 text-sm font-bold bg-sage-600 text-white rounded-full hover:bg-sage-500 disabled:opacity-50"
                    style={{ textShadow: 'none' }}
                  >
                    Done ✓
                  </button>
                ) : (
                  <span className="shrink-0 px-2 py-0.5 text-sm font-semibold bg-sun-400 text-forest-900 rounded-full" style={{ textShadow: 'none' }}>
                    Sent ⏳
                  </span>
                )}
              </div>
            )
          })}
        </div>
        {more && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-9 flex items-end justify-center rounded-b-xl text-lg font-semibold"
               style={{ background: 'linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.65))' }}>
            ▼ more
          </div>
        )}
      </div>
    </section>
  )
}

export default function KioskPage() {
  const [session, setSession] = useState('checking') // 'checking' | 'signedOut' | 'in'
  const [board, setBoard] = useState(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [busyKey, setBusyKey] = useState(null)
  const [weather, setWeather] = useState(null)
  const [weatherFailed, setWeatherFailed] = useState(false)
  const [radarOpen, setRadarOpen] = useState(false)
  const [petOpen, setPetOpen] = useState(null) // { childId, petId } while a pet window is open
  const [petBusy, setPetBusy] = useState(false)
  const [calendar, setCalendar] = useState(null)
  const [calendarFailed, setCalendarFailed] = useState(false)
  const toastTimer = useRef(null)
  const [calOffset, setCalOffset] = useState(0) // how many weeks the calendar is scrolled forward
  const calTimer = useRef(null)

  // ?kiosk&signout signs the display out (to switch accounts)
  useEffect(() => {
    let alive = true
    ;(async () => {
      const params = new URLSearchParams(window.location.search)
      if (params.has('signout')) {
        await supabase.auth.signOut()
        params.delete('signout')
        const qs = params.toString().replace(/=(&|$)/g, '$1')
        window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`)
      }
      const { data } = await supabase.auth.getSession()
      if (alive) setSession(data.session ? 'in' : 'signedOut')
    })()
    return () => { alive = false }
  }, [])

  const load = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc('kiosk_board')
    if (rpcError) {
      setError(rpcError.message)
      return
    }
    setError('')
    setBoard(data)
  }, [])

  useEffect(() => {
    if (session !== 'in') return
    load()
    const refresh = setInterval(load, REFRESH_MS)
    const reload = setTimeout(() => window.location.reload(), RELOAD_MS)
    return () => { clearInterval(refresh); clearTimeout(reload) }
  }, [session, load])

  useEffect(() => () => { clearTimeout(toastTimer.current); clearTimeout(calTimer.current) }, [])

  // Scroll the calendar by a week; after a minute with no key press it goes back to this week
  const moveCalendar = useCallback((delta, max) => {
    setCalOffset(o => Math.max(0, Math.min(max, o + delta)))
    clearTimeout(calTimer.current)
    calTimer.current = setTimeout(() => setCalOffset(0), CAL_RESET_MS)
  }, [])
  const resetCalendar = useCallback(() => {
    clearTimeout(calTimer.current)
    setCalOffset(0)
  }, [])

  // Weather: now, then every 15 minutes. If it fails, the last good reading stays up.
  useEffect(() => {
    if (session !== 'in') return
    let alive = true
    const get = () => fetchWeather()
      .then(w => { if (alive) { setWeather(w); setWeatherFailed(false) } })
      .catch(() => { if (alive) setWeatherFailed(true) })
    get()
    const t = setInterval(get, WEATHER_MS)
    return () => { alive = false; clearInterval(t) }
  }, [session])

  // Calendar: now, then every 15 minutes (fetched by the kiosk-calendar function, see supabase/functions)
  useEffect(() => {
    if (session !== 'in') return
    let alive = true
    const get = async () => {
      const { data, error: fnError } = await supabase.functions.invoke('kiosk-calendar')
      if (!alive) return
      if (fnError || !data || data.error) {
        setCalendarFailed(true)
      } else {
        setCalendar(data)
        setCalendarFailed(false)
      }
    }
    get()
    const t = setInterval(get, CALENDAR_MS)
    return () => { alive = false; clearInterval(t) }
  }, [session])

  const closeRadar = useCallback(() => {
    setRadarOpen(false)
    // Put the keyboard focus back on the weather button
    setTimeout(() => document.querySelector('[data-weather]')?.focus(), 0)
  }, [])

  const closePet = useCallback(() => {
    const childId = petOpen?.childId
    setPetOpen(null)
    // Back to that child's window
    setTimeout(() => document.querySelector(`[data-child="${childId}"]`)?.focus(), 0)
  }, [petOpen?.childId])

  const showToast = (text) => {
    clearTimeout(toastTimer.current)
    setToast(text)
    toastTimer.current = setTimeout(() => setToast(''), 5000)
  }

  const careFor = async (child, pet, item) => {
    setPetBusy(true)
    const { error: rpcError } = item
      ? await supabase.rpc('kiosk_pet_use_item', { p_child_id: child.id, p_pet_id: pet.id, p_item_id: item.id })
      : await supabase.rpc('kiosk_pet_cuddle', { p_child_id: child.id, p_pet_id: pet.id })
    if (rpcError) showToast(rpcError.message)
    else showToast(item ? CATEGORY[item.category].done(pet.name, item.name) : `${pet.name} loves cuddles! 🥰`)
    await load()
    setPetBusy(false)
  }

  const buyFor = async (child, item) => {
    setPetBusy(true)
    const { error: rpcError } = await supabase.rpc('kiosk_pet_buy_item', { p_child_id: child.id, p_item_id: item.id })
    showToast(rpcError ? rpcError.message : `Bought ${item.name}! 🛍️`)
    await load()
    setPetBusy(false)
  }

  // Start with the first window selected so the keyboard works straight away
  const firstFocus = useRef(false)
  useEffect(() => {
    if (board && !firstFocus.current) {
      firstFocus.current = true
      document.querySelector('[data-zone]')?.focus()
    }
  }, [board])

  const markDone = async (child, chore) => {
    const key = `${child.id}:${chore.id}`
    setBusyKey(key)
    const { error: rpcError } = await supabase.rpc('kiosk_submit_chore', { p_child_id: child.id, p_chore_id: chore.id })
    setBusyKey(null)
    clearTimeout(toastTimer.current)
    setToast(rpcError ? `Could not send it: ${rpcError.message}` : `Nice work, ${child.name}! ${chore.name} was sent to a parent. 🎉`)
    toastTimer.current = setTimeout(() => setToast(''), 5000)
    await load()
  }

  // (With the radar open, up and down switch it to the 7 day forecast; see RadarOverlay.)
  // Left and right (like Tab) move between the windows: each child, the weather, the calendar.
  // Inside a window, up and down pick a chore or change the calendar week (handled by that window).
  const onKeyDown = (e) => {
    if (radarOpen) {
      if (e.key === 'Escape') closeRadar()
      return
    }
    if (petOpen) return // the pet window handles its own keys
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const zones = [...document.querySelectorAll('[data-zone]')]
    if (zones.length === 0) return
    const here = zones.indexOf(document.activeElement?.closest?.('[data-zone]'))
    const step = e.key === 'ArrowRight' ? 1 : -1
    const next = here < 0 ? zones[0] : zones[(here + step + zones.length) % zones.length]
    e.preventDefault()
    next.focus()
  }

  useEffect(() => {
    document.body.classList.add('kiosk')
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = 'https://fonts.googleapis.com/css2?family=Noto+Color+Emoji&display=swap'
    document.head.appendChild(link)
    return () => { document.body.classList.remove('kiosk'); link.remove() }
  }, [])

  if (session === 'checking') {
    return <div className="min-h-screen bg-forest-800 flex items-center justify-center text-white text-3xl">Loading...</div>
  }
  if (session === 'signedOut') {
    return <KioskLogin onDone={() => setSession('in')} />
  }

  // Alphabetical, so Elliott is on top and Emerson underneath
  const children = [...(board?.children || [])].sort((a, b) => a.name.localeCompare(b.name))

  return (
    <Stage onKeyDown={onKeyDown}>
      <Backdrop />

      <div className="absolute left-0 top-0 bottom-0 p-3 flex flex-col gap-3" style={{ width: LEFT_W }}>
        {!board ? (
          <p className="text-2xl font-semibold m-auto">Loading the chore list...</p>
        ) : (
          children.map(child => (
            <ChildPanel
              key={child.id} child={child} items={boardFor(board, child)}
              pets={(board.pets || []).filter(p => p.child_id === child.id)}
              busyKey={busyKey} onDone={markDone}
              onOpenPet={(c, p) => { setRadarOpen(false); setPetOpen({ childId: c.id, petId: p.id }) }}
            />
          ))
        )}
      </div>

      <Clock />
      <WeatherWidget weather={weather} failed={weatherFailed} onOpen={() => { setPetOpen(null); setRadarOpen(true) }} />
      {/* Hidden (not removed) while a pet window is open, so the wallpaper shows behind it */}
      <div style={{ visibility: petOpen ? 'hidden' : 'visible' }}>
        <CalendarPanel calendar={calendar} failed={calendarFailed} offset={calOffset} onMove={moveCalendar} onReset={resetCalendar} />
      </div>
      {radarOpen && <RadarOverlay onClose={closeRadar} />}
      {petOpen && (() => {
        const child = children.find(c => c.id === petOpen.childId)
        const pet = (board?.pets || []).find(p => p.id === petOpen.petId)
        if (!child || !pet) return null
        return (
          <PetCareOverlay
            child={child} pet={pet} busy={petBusy}
            items={(board.care_items || []).filter(i => i.child_id === child.id)}
            tier={board.species_tiers?.[pet.species_id] ?? 1}
            shop={board.shop || []}
            tokens={(board.pet_tokens || []).find(t => t.child_id === child.id)?.tokens ?? 0}
            onBuy={(item) => buyFor(child, item)}
            onUse={(item) => careFor(child, pet, item)}
            onCuddle={() => careFor(child, pet, null)}
            onClose={closePet}
          />
        )
      })()}

      {error && (
        <div className="absolute rounded-2xl bg-red-100 text-red-700 px-5 py-3 text-xl font-semibold" style={{ left: LEFT_W + 24, right: 24, top: 100 }}>
          Can&apos;t reach the chore list right now. Trying again soon.
        </div>
      )}
      {toast && (
        <div
          role="status"
          className="absolute z-30 rounded-full bg-sun-500 text-forest-900 text-2xl font-bold text-center px-6 py-3 shadow-2xl"
          style={{ left: LEFT_W + 48, right: 48, bottom: 40 }}
        >
          {toast}
        </div>
      )}
    </Stage>
  )
}
