// What the kitchen board shows for one child. The board data comes from kiosk_board() in
// supabase/kiosk.sql; the rules here mirror the ones submit_chore enforces in the database
// (which always has the final say), see supabase/rls-policies.sql.
import { CHORE_TIMES } from './choreKinds.js'

// Short labels: the board has little room
const TIME_LABEL = { morning: 'Morning only', evening: 'Evening only' }

const has = (list, childId, choreId) => list.some(x => x.child_id === childId && x.chore_id === choreId)
const hasOther = (list, childId, choreId) => list.some(x => x.child_id !== childId && x.chore_id === choreId)
const hasAny = (list, choreId) => list.some(x => x.chore_id === choreId)

// Returns the chores to show for this child, each with a state:
//   ready    can be marked done now
//   pending  already sent to a parent, waiting for approval
//   later    not available right now (wrong day or time of day); `label` says why
export function boardFor(board, child) {
  const out = []
  const weekend = board.isodow >= 6
  for (const chore of board.chores) {
    // Assigned to someone else
    if (chore.assigned_to && chore.assigned_to !== child.id) continue

    const upForGrabs = !chore.assigned_to && !chore.assign_all

    // Finished chores clear off the list: one-time chores for good, daily chores until tomorrow
    if (chore.frequency === 'once') {
      const done = chore.assign_all ? has(board.done_once, child.id, chore.id) : hasAny(board.done_once, chore.id)
      if (done) continue
    }
    if (chore.frequency === 'daily' && has(board.done_today, child.id, chore.id)) continue

    // Up for grabs: gone once another child has sent it in or finished it today
    if (upForGrabs) {
      if (hasOther(board.pending, child.id, chore.id)) continue
      if (chore.frequency !== 'once' && hasOther(board.done_today, child.id, chore.id)) continue
    }

    if (has(board.pending, child.id, chore.id)) {
      out.push({ chore, state: 'pending' })
      continue
    }

    let label = null
    if (chore.available_days === 'weekdays' && weekend) label = 'Weekdays only'
    else if (chore.available_days === 'weekends' && !weekend) label = 'Weekends only'
    else {
      const t = CHORE_TIMES[chore.available_time]
      if (t?.from && (board.hour < t.from || board.hour >= t.to)) label = TIME_LABEL[chore.available_time]
    }
    out.push(label ? { chore, state: 'later', label } : { chore, state: 'ready' })
  }
  return out
}

// The order chores go in on the board, most relevant first:
//   1. daily chores that are inside their time window right now (e.g. a morning chore, in the morning)
//   2. the other daily chores
//   3. weekly and one-time chores
//   4. goals, then challenges
//   5. chores already sent to a parent
// Chores that aren't available right now (wrong day, or outside their morning/evening hours) are left off.
export function sortForBoard(items) {
  const rank = ({ chore, state }) => {
    if (state === 'pending') return 5
    if (chore.kind === 'goal') return 3
    if (chore.kind === 'challenge') return 4
    if (chore.frequency === 'daily') return chore.available_time && chore.available_time !== 'any' ? 0 : 1
    return 2
  }
  return items
    .filter(i => i.state !== 'later')
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
    .map(x => x.item)
}
