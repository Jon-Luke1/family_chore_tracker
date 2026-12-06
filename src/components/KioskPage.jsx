import { useState, useEffect, useCallback, useRef, useLayoutEffect } from 'react'
import { supabase } from '../lib/supabase'
import { boardFor, sortForBoard } from '../lib/kiosk'
import { CHORE_KINDS } from '../lib/choreKinds'
import Avatar from './Avatar'
import PetSprite from './PetSprite'
import { petMood } from '../lib/petArt'
import { buildDays } from '../lib/calendar'
import { fetchWeather, RADAR_URL, RADAR_NAME, PLACE } from '../lib/weather'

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
const CALENDAR_MS = 15 * 60 * 1000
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
      data-nav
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

// The radar loop, on top of the calendar area until it's closed
function RadarOverlay({ onClose }) {
  const closeRef = useRef(null)
  const [stamp] = useState(() => Math.floor(Date.now() / (5 * 60 * 1000))) // a fresh picture every 5 minutes
  useEffect(() => {
    closeRef.current?.focus()
    const t = setTimeout(onClose, RADAR_OPEN_MS)
    return () => clearTimeout(t)
  }, [onClose])
  return (
    <section
      className="absolute rounded-3xl overflow-hidden flex flex-col z-20"
      style={{ left: LEFT_W + 24, right: 24, top: 140, bottom: 24, background: '#0b0f10' }}
    >
      <header className="flex items-center justify-between px-6 pt-3 pb-2">
        <h2 className="text-3xl font-bold">📡 Radar · {RADAR_NAME}</h2>
        <button
          ref={closeRef}
          data-nav
          onClick={onClose}
          className="h-11 px-6 text-2xl font-bold bg-white text-gray-900 rounded-full focus:outline-none focus:ring-4 focus:ring-sun-500"
        >
          Close ✕
        </button>
      </header>
      <div className="flex-1 min-h-0 flex items-center justify-center pb-3">
        <img src={`${RADAR_URL}?t=${stamp}`} alt="Weather radar loop" className="max-h-full max-w-full object-contain" />
      </div>
    </section>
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
function CalendarPanel({ calendar, failed }) {
  const days = calendar && calendar.calendars.length > 0 ? buildDays(calendar) : null
  return (
    <section
      className="absolute rounded-3xl overflow-hidden flex flex-col"
      style={{ left: LEFT_W + 24, right: 24, top: 140, bottom: 24, background: 'rgba(0,0,0,0.42)', textShadow: '0 1px 6px rgba(0,0,0,0.6)' }}
    >
      <h2 className="px-5 pt-3 pb-1 text-3xl font-bold flex items-baseline gap-3">
        📅 Family calendar
        {failed && <span className="text-lg font-medium text-sun-300">(can&apos;t refresh right now)</span>}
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

function ChildPanel({ child, items, pets, busyKey, onDone }) {
  const list = sortForBoard(items)
  const todo = list.filter(i => i.state === 'ready').length
  const scroller = useRef(null)
  const more = useMoreBelow(scroller, [list.length])

  return (
    <section
      className="flex-1 min-h-0 rounded-2xl p-3 flex flex-col text-white"
      style={{ background: 'rgba(0,0,0,0.45)', textShadow: '0 1px 6px rgba(0,0,0,0.6)' }}
    >
      <header className="flex items-center gap-3 mb-2">
        <Avatar childId={child.id} name={child.name} size={40} />
        <h2 className="text-2xl font-bold leading-none shrink-0">{child.name}</h2>
        {pets.length > 0 && (
          <span className="flex items-center min-w-0 -space-x-1">
            {pets.map(p => <PetBadge key={p.id} pet={p} size={pets.length <= 2 ? 30 : pets.length <= 4 ? 26 : 22} />)}
          </span>
        )}
        <span className="ml-auto text-lg font-semibold text-sun-300 whitespace-nowrap">
          {todo > 0 ? `${todo} to do` : 'All done! 🎉'}
        </span>
      </header>

      <div className="relative flex-1 min-h-0">
        <div ref={scroller} className="kiosk-scroll h-full overflow-y-auto pr-1 flex flex-col gap-1.5">
          {list.map(({ chore, state }) => {
            const key = `${child.id}:${chore.id}`
            const icon = KIND_ICON[chore.kind]
            return (
              <div key={key} className="h-[48px] shrink-0 flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 pl-2.5 pr-2 focus-within:border-sun-400 focus-within:bg-white/20">
                <div className="flex-1 min-w-0">
                  <FitText text={icon ? `${icon} ${chore.name}` : chore.name} className="font-semibold leading-tight" />
                  <p className="text-xs leading-none mt-0.5 text-sun-300">+{chore.token_reward} tokens</p>
                </div>
                {state === 'ready' ? (
                  <button
                    data-nav
                    onClick={() => onDone(child, chore)}
                    disabled={busyKey === key}
                    className="shrink-0 h-7 px-2.5 text-sm font-bold bg-sage-600 text-white rounded-full
                               focus:outline-none focus:ring-2 focus:ring-sun-400 focus:bg-sage-500 hover:bg-sage-500 disabled:opacity-50"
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
  const [calendar, setCalendar] = useState(null)
  const [calendarFailed, setCalendarFailed] = useState(false)
  const toastTimer = useRef(null)
  const refocus = useRef(null) // position in the list of Done buttons to focus again after a refresh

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

  useEffect(() => () => clearTimeout(toastTimer.current), [])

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

  // After the board changes, keep the keyboard focus on a sensible Done button
  const firstFocus = useRef(false)
  useEffect(() => {
    if (!board) return
    const buttons = [...document.querySelectorAll('[data-nav]')]
    if (!firstFocus.current) {
      firstFocus.current = true
      buttons[0]?.focus()
    } else if (refocus.current !== null) {
      buttons[Math.min(refocus.current, buttons.length - 1)]?.focus()
    }
    refocus.current = null
  }, [board])

  const markDone = async (child, chore) => {
    const key = `${child.id}:${chore.id}`
    const buttons = [...document.querySelectorAll('[data-nav]')]
    refocus.current = Math.max(0, buttons.indexOf(document.activeElement))
    setBusyKey(key)
    const { error: rpcError } = await supabase.rpc('kiosk_submit_chore', { p_child_id: child.id, p_chore_id: chore.id })
    setBusyKey(null)
    clearTimeout(toastTimer.current)
    setToast(rpcError ? `Could not send it: ${rpcError.message}` : `Nice work, ${child.name}! ${chore.name} was sent to a parent. 🎉`)
    toastTimer.current = setTimeout(() => setToast(''), 5000)
    await load()
  }

  // Arrow keys step through the Done buttons, the same order as Tab
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && radarOpen) {
      closeRadar()
      return
    }
    const buttons = [...document.querySelectorAll('[data-nav]')]
    const at = buttons.indexOf(document.activeElement)
    if (at < 0) return
    let next = null
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = buttons[(at + 1) % buttons.length]
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = buttons[(at - 1 + buttons.length) % buttons.length]
    if (next) {
      e.preventDefault()
      next.focus()
    }
  }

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
            <ChildPanel key={child.id} child={child} items={boardFor(board, child)} pets={(board.pets || []).filter(p => p.child_id === child.id)} busyKey={busyKey} onDone={markDone} />
          ))
        )}
      </div>

      <Clock />
      <WeatherWidget weather={weather} failed={weatherFailed} onOpen={() => setRadarOpen(true)} />
      <CalendarPanel calendar={calendar} failed={calendarFailed} />
      {radarOpen && <RadarOverlay onClose={closeRadar} />}

      {error && (
        <div className="absolute rounded-2xl bg-red-100 text-red-700 px-5 py-3 text-xl font-semibold" style={{ left: LEFT_W + 24, right: 24, top: 100 }}>
          Can&apos;t reach the chore list right now. Trying again soon.
        </div>
      )}
      {toast && (
        <div
          role="status"
          className="absolute rounded-full bg-sun-500 text-forest-900 text-2xl font-bold text-center px-6 py-3 shadow-2xl"
          style={{ left: LEFT_W + 48, right: 48, bottom: 40 }}
        >
          {toast}
        </div>
      )}
    </Stage>
  )
}
