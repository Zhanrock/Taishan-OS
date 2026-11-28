// ── SLEEP GRACE SYSTEM ──
// A night is graded against its lights-out target: the wake target of the
// morning it ends on, minus SLEEP_NEED_MINS. With the default 08:00 wake
// target that is 00:00, which gives the original fixed bands:
//   up to lights-out          -> ok    (clean)
//   up to lights-out + 2h     -> late  (LATE NIGHT, yellow badge)
//   later, until wake target  -> grace (GRACE DAY, orange badge)
//   wake target-18:00         -> ok    (daytime nap edge case)
const SLEEP_NEED_MINS = 8 * 60;
const SLEEP_LATE_MINS = 2 * 60;

// The morning a sleep entry ends on. Entries are dated the day they're
// logged: a bedtime from 18:00 on ends the next morning, a small-hours one
// (or a daytime nap) the same day.
function sleepWakeDate(date, timeStr) {
  const h = Number(String(timeStr).split(':')[0]);
  if (h < 18) return date;
  const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() + 1);
  return d.toLocaleDateString('en-CA');
}

// Lights-out for the night ending on wakeDate, as HH:MM.
function lightsOutFor(wakeDate) {
  const [h, m] = wakeTargetFor(wakeDate).split(':').map(Number);
  const mins = ((h * 60 + m - SLEEP_NEED_MINS) % 1440 + 1440) % 1440;
  return String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
}

function sleepGraceLevel(timeStr, date = today()) {
  if (!timeStr) return null;
  const wakeDate = sleepWakeDate(date, timeStr);
  const t = sleepClockMinutes(timeStr);
  const lo = sleepClockMinutes(lightsOutFor(wakeDate));
  const wake = sleepClockMinutes(wakeTargetFor(wakeDate));
  if (t < lo) return 'ok';
  if (t <= lo + SLEEP_LATE_MINS) return 'late';
  if (t < wake) return 'grace';
  return 'ok';
}

// Minutes asleep: to the logged wake time for that morning if there is one,
// otherwise to that morning's wake target (an estimate).
function sleepWakeFor(date, timeStr) {
  const wakeDate = sleepWakeDate(date, timeStr);
  const logged = (state.wakeLog && state.wakeLog.date === wakeDate) ? state.wakeLog
               : (state.wakeHistory || []).find(e => e.date === wakeDate);
  return logged ? { time: logged.time, actual: true } : { time: wakeTargetFor(wakeDate), actual: false };
}

function sleepDurationMinutes(sleepTimeStr, date = today()) {
  if (!sleepTimeStr) return null;
  const [sh, sm] = sleepTimeStr.split(':').map(Number);
  const [wh, wm] = sleepWakeFor(date, sleepTimeStr).time.split(':').map(Number);
  const diff = ((wh * 60 + wm) - (sh * 60 + sm) + 1440) % 1440;
  if (diff <= 0 || diff > 16 * 60) return null;
  return diff;
}

function sleepDuration(sleepTimeStr, date = today()) {
  const diff = sleepDurationMinutes(sleepTimeStr, date);
  if (diff == null) return null;
  const hours = Math.floor(diff / 60), minutes = diff % 60;
  const est = sleepWakeFor(date, sleepTimeStr).actual ? '' : '~';
  return minutes > 0 ? `${est}${hours}h ${minutes}m sleep` : `${est}${hours}h sleep`;
}

// Monotonic bedtime scale for averaging/charting: 18:00 -> 0, running forward
// through midnight to 17:59 the next day -> 1439. Lower = earlier bedtime.
function sleepClockMinutes(timeStr) {
  if (!timeStr) return null;
  const [h, m] = timeStr.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return (h * 60 + m - 18 * 60 + 1440) % 1440;
}

function sleepClockMinutesToTimeLabel(cm) {
  if (cm == null) return '';
  const total = (cm + 18 * 60) % 1440;
  const h = Math.floor(total / 60), m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function fmtMinutesAsHM(mins) {
  if (mins == null) return '—';
  const sign = mins < 0 ? '-' : '';
  const h = Math.floor(Math.abs(mins) / 60), m = Math.round(Math.abs(mins) % 60);
  return m ? `${sign}${h}h ${m}m` : `${sign}${h}h`;
}

// ── SLEEP HISTORY (per-night log, unlike sleepLog which only keeps last night) ──
// wakeTime is set once the morning's wake is logged; until then
// durationMinutes is an estimate to the wake target.
function buildSleepHistoryEntry(date, time) {
  const wake = sleepWakeFor(date, time);
  const entry = { date, time, graceLevel: sleepGraceLevel(time, date), durationMinutes: sleepDurationMinutes(time, date) };
  if (wake.actual) entry.wakeTime = wake.time;
  return entry;
}

// Called after a wake log: the night that ended this morning gets its real
// duration. Returns true if an entry changed.
function refreshSleepEntryForWake(wakeDate) {
  const e = (state.sleepHistory || []).find(x => sleepWakeDate(x.date, x.time) === wakeDate);
  if (!e) return false;
  const fresh = buildSleepHistoryEntry(e.date, e.time);
  fresh.graceLevel = e.graceLevel; // keep the grade it was logged with
  if (fresh.wakeTime === e.wakeTime && fresh.durationMinutes === e.durationMinutes) return false;
  Object.assign(e, fresh);
  return true;
}

function upsertSleepHistoryEntry(entry) {
  const idx = state.sleepHistory.findIndex(e => e.date === entry.date);
  if (idx >= 0) state.sleepHistory[idx] = entry; else state.sleepHistory.push(entry);
  state.sleepHistory.sort((a, b) => a.date.localeCompare(b.date));
}

async function persistSleepHistory() {
  setSyncStatus('syncing');
  await db.from('habits').upsert({
    user_id: currentUser.id, habit_id: 'sleepHistory',
    count: today(), last_checked: JSON.stringify(state.sleepHistory), history: []
  }, { onConflict: 'user_id,habit_id' });
  setSyncStatus('synced');
}

function loadSleepHistoryFromRow(row) {
  try {
    const parsed = JSON.parse(row.last_checked);
    if (Array.isArray(parsed)) state.sleepHistory = parsed;
  } catch (e) {}
}
