import { useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { boardFor } from '../lib/kiosk'
import { CHORE_KINDS } from '../lib/choreKinds'
import Avatar from './Avatar'

// The kitchen TV: every child's chores side by side, a spot for the family calendar, and big
// buttons that work with a keyboard (Tab / arrow keys / Enter) or a mouse. Open it with ?kiosk
// at the end of the site's address. Signs in as the limited kitchen account (supabase/kiosk.sql).
const REFRESH_MS = 30000
const RELOAD_MS = 6 * 60 * 60 * 1000 // reload now and then so the TV picks up new versions of the app
const CALENDAR_URL = import.meta.env.VITE_KIOSK_CALENDAR_URL // optional: a calendar page to embed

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
      <form onSubmit={submit} className="bg-white rounded-3xl p-10 w-full max-w-xl space-y-5">
        <h1 className="text-3xl font-bold text-forest-800 text-center">📺 Set up the kitchen display</h1>
        <p className="text-gray-500 text-center">Sign in once with the kitchen account. This screen stays signed in.</p>
        {error && <div className="bg-red-50 text-red-600 p-3 rounded-xl">{error}</div>}
        <input
          type="email" value={email} onChange={e => setEmail(e.target.value)} required autoFocus
          placeholder="Kitchen account email" autoComplete="username"
          className="w-full px-5 py-4 text-xl border rounded-2xl focus:outline-none focus:ring-4 focus:ring-sun-500"
        />
        <input
          type="password" value={password} onChange={e => setPassword(e.target.value)} required
          placeholder="Password" autoComplete="current-password"
          className="w-full px-5 py-4 text-xl border rounded-2xl focus:outline-none focus:ring-4 focus:ring-sun-500"
        />
        <button
          type="submit" disabled={busy}
          className="w-full py-4 text-xl font-semibold bg-sage-600 text-white rounded-full focus:outline-none focus:ring-4 focus:ring-sun-500 disabled:opacity-50"
        >
          {busy ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}

function Clock() {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="text-right">
      <p className="text-5xl font-bold tabular-nums">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
      <p className="text-xl text-sage-300">{now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</p>
    </div>
  )
}

function CalendarPanel() {
  return (
    <section className="rounded-3xl bg-white/95 overflow-hidden flex flex-col min-h-[24rem]">
      <h2 className="px-6 pt-5 pb-3 text-3xl font-bold text-forest-800">📅 Family calendar</h2>
      {CALENDAR_URL ? (
        <iframe title="Family calendar" src={CALENDAR_URL} className="flex-1 w-full border-0" />
      ) : (
        <div className="flex-1 flex items-center justify-center text-center px-6 text-gray-400 text-xl">
          The family calendar will show up here.
        </div>
      )}
    </section>
  )
}

function ChildColumn({ child, items, colIndex, busyKey, onDone }) {
  const groups = [
    { key: 'chore', title: null, list: items.filter(i => !i.chore.kind || i.chore.kind === 'chore') },
    { key: 'goal', title: `${CHORE_KINDS.goal.icon} Goals`, list: items.filter(i => i.chore.kind === 'goal') },
    { key: 'challenge', title: `${CHORE_KINDS.challenge.icon} Challenges`, list: items.filter(i => i.chore.kind === 'challenge') },
  ].filter(g => g.list.length > 0)
  let row = -1

  return (
    <section className="rounded-3xl bg-white/95 p-6 flex flex-col gap-4">
      <header className="flex items-center gap-4">
        <Avatar childId={child.id} name={child.name} size={72} />
        <h2 className="text-4xl font-bold text-forest-800">{child.name}</h2>
      </header>

      {groups.map(g => (
        <div key={g.key} className="space-y-3">
          {g.title && <h3 className="text-2xl font-semibold text-forest-700">{g.title}</h3>}
          {g.list.map(({ chore, state, label }) => {
            const key = `${child.id}:${chore.id}`
            if (state === 'ready') row += 1
            return (
              <div key={key} className="flex items-center justify-between gap-4 rounded-2xl border-2 border-sage-100 bg-white px-5 py-4">
                <div className="min-w-0">
                  <p className="text-2xl font-semibold text-gray-800">{chore.name}</p>
                  {chore.description && <p className="text-lg text-gray-500 truncate">{chore.description}</p>}
                </div>
                {state === 'ready' ? (
                  <button
                    data-col={colIndex}
                    data-row={row}
                    onClick={() => onDone(child, chore, colIndex, row)}
                    disabled={busyKey === key}
                    className="shrink-0 px-8 py-4 text-2xl font-bold bg-sage-600 text-white rounded-full transition-all
                               focus:outline-none focus:ring-8 focus:ring-sun-500 focus:scale-105 hover:bg-sage-700 disabled:opacity-50"
                  >
                    Done ✓
                  </button>
                ) : state === 'pending' ? (
                  <span className="shrink-0 px-5 py-3 text-xl font-semibold bg-sun-100 text-sun-700 rounded-full">Sent ⏳</span>
                ) : (
                  <span className="shrink-0 px-5 py-3 text-xl bg-gray-100 text-gray-400 rounded-full">{label}</span>
                )}
              </div>
            )
          })}
        </div>
      ))}
      {items.length === 0 && (
        <p className="text-2xl text-sage-700 text-center py-10">All done! 🎉</p>
      )}
    </section>
  )
}

export default function KioskPage() {
  const [session, setSession] = useState('checking') // 'checking' | 'signedOut' | 'in'
  const [board, setBoard] = useState(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [busyKey, setBusyKey] = useState(null)
  const toastTimer = useRef(null)
  const refocus = useRef(null) // button to focus again after the board refreshes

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

  // Put the keyboard focus back on a sensible button after the board changes
  useEffect(() => {
    const spot = refocus.current
    if (!spot || !board) return
    refocus.current = null
    const inCol = [...document.querySelectorAll(`[data-col="${spot.col}"]`)]
    const target = inCol.find(b => Number(b.dataset.row) >= spot.row) || inCol[inCol.length - 1]
      || document.querySelector('[data-col]')
    target?.focus()
  }, [board])

  // First load: start on the first Done button so Enter works right away
  const firstFocus = useRef(false)
  useEffect(() => {
    if (board && !firstFocus.current) {
      firstFocus.current = true
      document.querySelector('[data-col]')?.focus()
    }
  }, [board])

  const markDone = async (child, chore, col, row) => {
    const key = `${child.id}:${chore.id}`
    setBusyKey(key)
    const { error: rpcError } = await supabase.rpc('kiosk_submit_chore', { p_child_id: child.id, p_chore_id: chore.id })
    setBusyKey(null)
    clearTimeout(toastTimer.current)
    setToast(rpcError ? `Could not send it: ${rpcError.message}` : `${chore.name} sent to a parent to approve, ${child.name}! 🎉`)
    toastTimer.current = setTimeout(() => setToast(''), 5000)
    refocus.current = { col, row }
    await load()
  }

  // Arrow keys move between the Done buttons: up/down within a child, left/right between children
  const onKeyDown = (e) => {
    const el = document.activeElement
    if (!el?.dataset || el.dataset.col === undefined) return
    const col = Number(el.dataset.col)
    const row = Number(el.dataset.row)
    const at = (c, r) => document.querySelector(`[data-col="${c}"][data-row="${r}"]`)
    let next = null
    if (e.key === 'ArrowDown') next = at(col, row + 1)
    else if (e.key === 'ArrowUp') next = at(col, row - 1)
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const dir = e.key === 'ArrowRight' ? 1 : -1
      for (let c = col + dir; c >= 0 && c < 8 && !next; c += dir) {
        next = at(c, row) || [...document.querySelectorAll(`[data-col="${c}"]`)].pop() || null
      }
    }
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

  return (
    <div className="min-h-screen bg-forest-800 text-white p-8 cursor-default" onKeyDown={onKeyDown}>
      <header className="flex items-center justify-between mb-6">
        <h1 className="text-5xl font-bold">🏠 Today&apos;s Chores</h1>
        <Clock />
      </header>

      {error && (
        <div className="mb-4 bg-red-100 text-red-700 rounded-2xl px-5 py-3 text-xl">
          Can&apos;t reach the chore list right now ({error}). Trying again soon.
        </div>
      )}
      {toast && (
        <div role="status" className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 bg-sun-500 text-forest-900 text-2xl font-semibold rounded-full px-8 py-4 shadow-2xl">
          {toast}
        </div>
      )}

      {!board ? (
        <p className="text-2xl text-sage-300">Loading the chore list...</p>
      ) : (
        <div className="grid gap-6 items-start" style={{ gridTemplateColumns: `repeat(${Math.max(board.children.length, 1) + 1}, minmax(0, 1fr))` }}>
          {board.children.map((child, i) => (
            <ChildColumn
              key={child.id}
              child={child}
              items={boardFor(board, child)}
              colIndex={i}
              busyKey={busyKey}
              onDone={markDone}
            />
          ))}
          <CalendarPanel />
        </div>
      )}
    </div>
  )
}
