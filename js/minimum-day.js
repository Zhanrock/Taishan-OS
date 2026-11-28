// ── MINIMUM DAY ──
// Wake log, meal log, weigh-in, and the minimum-day badge. Everything here is a
// per-user `habits` key/value row (see README, Database Tables):
//   wakeTarget  last_checked = [{from:'YYYY-MM-DD', time:'HH:MM'}]  dated steps
//   wakeLog     last_checked = {date, time, graceLevel, target}      today only
//   wakeHistory last_checked = [{date, time, graceLevel, target}]    per day
//   mealLog     last_checked = {'YYYY-MM-DD': {breakfast, lunch, dinner, snack}}
//   weightLog   last_checked = [{date, kg}]
//   minimumDay  streak-shaped: count = streak, last_checked = last day met,
//               history = every day the minimum was met
// The badge's four dots are computed live from data that already exists; only
// the met/not-met outcome is cached in `minimumDay`, because `last_done` keeps
// a single date and can't answer "did I train on the 3rd" later.

const WAKE_ON_TIME_MINS = 15;  // within target+15 -> ok
const WAKE_GRACE_MINS   = 60;  // within target+60 -> grace; later -> missed
const MEALS = [
  { id:'breakfast', label:'Breakfast', emoji:'🍳', required:true },
  { id:'lunch',     label:'Lunch',     emoji:'🍛', required:true },
  { id:'dinner',    label:'Dinner',    emoji:'🍲', required:true },
  { id:'snack',     label:'Snack',     emoji:'🥛', required:false },
];

const HHMM_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;
const hhmmToMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const minToHHMM = (n) => { n = ((n % 1440) + 1440) % 1440; return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'); };
const nowHHMM   = () => { const d = new Date(); return minToHHMM(d.getHours() * 60 + d.getMinutes()); };
const normHHMM  = (t) => HHMM_RE.test(t || '') ? minToHHMM(hhmmToMin(t)) : null;
const dayOffset = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };

function parseJSONRow(row, fallback) {
  try { const v = JSON.parse(row.last_checked); return v ?? fallback; } catch (e) { return fallback; }
}

// Called from loadAllData() for each habits row.
function loadMinimumDayRow(row) {
  switch (row.habit_id) {
    case 'wakeTarget':  { const v = parseJSONRow(row, []); state.wakeTarget = Array.isArray(v) ? v : []; break; }
    case 'wakeLog':     { const v = parseJSONRow(row, null); state.wakeLog = v && v.date === today() ? v : null; break; }
    case 'wakeHistory': { const v = parseJSONRow(row, []); state.wakeHistory = Array.isArray(v) ? v : []; break; }
    case 'mealLog':     { const v = parseJSONRow(row, {}); state.mealLog = v && typeof v === 'object' && !Array.isArray(v) ? v : {}; break; }
    case 'weightLog':   { const v = parseJSONRow(row, []); state.weightLog = Array.isArray(v) ? v : []; break; }
    case 'minimumDay':  state.minimumDay = { count: Number(row.count) || 0, last_checked: row.last_checked || null, history: row.history || [] }; break;
  }
}

async function saveKV(habitId, value) {
  setSyncStatus('syncing');
  const { error } = await db.from('habits').upsert({
    user_id: currentUser.id, habit_id: habitId,
    count: today(), last_checked: JSON.stringify(value), history: []
  }, { onConflict: 'user_id,habit_id' });
  setSyncStatus(error ? 'error' : 'synced');
  return !error;
}

// ── WAKE TARGET ──
function wakeTargetFor(date) {
  const steps = (state.wakeTarget || []).filter(s => s && s.from && normHHMM(s.time) && s.from <= date)
    .sort((a, b) => a.from.localeCompare(b.from));
  return steps.length ? normHHMM(steps[steps.length - 1].time) : DEFAULT_WAKE_TARGET;
}

async function editWakeTarget() {
  const cur = wakeTargetFor(today());
  const val = prompt('Wake target from today on (HH:MM). Later dated steps you already set still apply.', cur);
  if (val == null) return;
  const t = normHHMM(val.trim());
  if (!t) { notify('⚠ Wake target', 'Use HH:MM, e.g. 08:30', 'var(--accent2)'); return; }
  const steps = (state.wakeTarget || []).filter(s => s.from !== today());
  steps.push({ from: today(), time: t });
  steps.sort((a, b) => a.from.localeCompare(b.from));
  state.wakeTarget = steps;
  await saveKV('wakeTarget', steps);
  notify('⏰ Wake target', t + ' from today', 'var(--accent4)');
  renderStreaks();
  if (typeof renderSleepLogStatus === 'function') renderSleepLogStatus();
  scheduleNightNotification();
}

// ── WAKE LOG ──
function wakeGraceLevel(time, target) {
  const late = hhmmToMin(time) - hhmmToMin(target);
  if (late <= WAKE_ON_TIME_MINS) return 'ok';
  if (late <= WAKE_GRACE_MINS) return 'grace';
  return 'missed';
}
const wakeCounts = (log) => !!log && (log.graceLevel === 'ok' || log.graceLevel === 'grace');

// Morning Routine opens when you're up: at the wake target, or earlier if the
// wake log says so; it closes at the end of the wake grace window.
function morningWindow() {
  const target = hhmmToMin(wakeTargetFor(today()));
  const woke = state.wakeLog ? hhmmToMin(state.wakeLog.time) : target;
  return { open: Math.min(target, woke), close: target + WAKE_GRACE_MINS };
}

async function logWake(timeArg) {
  const input = document.getElementById('wakeTimeInput');
  const time = normHHMM(timeArg || (input && input.value) || nowHHMM());
  if (!time) { notify('⚠ Wake Log', 'Use HH:MM', 'var(--accent2)'); return; }
  const t = today(), target = wakeTargetFor(t);
  const entry = { date: t, time, graceLevel: wakeGraceLevel(time, target), target };
  const prev = state.wakeLog;
  state.wakeLog = entry;
  const hist = (state.wakeHistory || []).filter(e => e.date !== t);
  hist.push(entry); hist.sort((a, b) => a.date.localeCompare(b.date));
  state.wakeHistory = hist;
  await saveKV('wakeLog', entry);
  await saveKV('wakeHistory', hist);
  if (refreshSleepEntryForWake(t)) await persistSleepHistory();

  // The Wake Up streak follows the log: a log inside grace checks in, a
  // corrected log that falls outside it takes today's check-in back.
  const st = state.streaks.wake;
  if (wakeCounts(entry) && st.last_checked !== t) await applyStreakCheckIn('wake');
  else if (!wakeCounts(entry) && st.last_checked === t && wakeCounts(prev)) await undoStreakCheckIn('wake');

  const msg = entry.graceLevel === 'ok' ? ['⏰ Up on time', time + ' — target ' + target, 'var(--success)']
            : entry.graceLevel === 'grace' ? ['⏰ Up — grace', time + ' — target ' + target + ', streak kept', '#ff9f6a']
            : ['⏰ Wake logged', time + ' — past the ' + target + ' window. Minimum day still possible tomorrow.', 'var(--danger)'];
  notify(...msg);
  computePhase(); renderStreaks(); renderWeek(); updatePhaseUI(); updateStats(); updateIntegrityUI();
  if (typeof renderSleepAnalytics === 'function') renderSleepAnalytics();
  if (typeof renderSleepLogStatus === 'function') renderSleepLogStatus();
  scheduleNightNotification();
}

function wakeCardHTML() {
  const target = wakeTargetFor(today()), log = state.wakeLog;
  const targetLine = `<div class="wake-target">target <b>${target}</b> · <a href="#" onclick="editWakeTarget();return false">edit</a></div>`;
  if (log) {
    const cls = log.graceLevel === 'ok' ? 'ok' : log.graceLevel === 'grace' ? 'grace' : 'missed';
    const lbl = log.graceLevel === 'ok' ? 'ON TIME' : log.graceLevel === 'grace' ? 'GRACE' : 'MISSED';
    return `${targetLine}<div class="wake-logged ${cls}">✓ Woke ${log.time} · ${lbl}</div>
      <div class="wake-row"><input type="time" id="wakeTimeInput" class="wake-input" value="${log.time}"><button class="streak-btn wake-fix" onclick="logWake()">FIX TIME</button></div>`;
  }
  return `${targetLine}<button class="streak-btn check" onclick="logWake(nowHHMM())">⏰ I'M UP — LOG NOW</button>
    <div class="wake-row"><input type="time" id="wakeTimeInput" class="wake-input" value="${nowHHMM()}"><button class="streak-btn wake-fix" onclick="logWake()">LOG THIS TIME</button></div>`;
}

// ── MEAL LOG ──
function mealsFor(date) { return (state.mealLog || {})[date] || {}; }

async function setMeal(mealId, time) {
  const t = today(), log = { ...(state.mealLog || {}) }, day = { ...(log[t] || {}) };
  if (time) day[mealId] = time; else delete day[mealId];
  if (Object.keys(day).length) log[t] = day; else delete log[t];
  state.mealLog = log;
  await saveKV('mealLog', log);
  renderMinimumDay();
}
function logMealNow(mealId) { return setMeal(mealId, nowHHMM()); }
function editMealTime(mealId, val) {
  const t = normHHMM(val);
  if (!t) return;
  return setMeal(mealId, t);
}
function clearMeal(mealId) { return setMeal(mealId, null); }

function mealCardHTML() {
  const day = mealsFor(today());
  return MEALS.map(m => {
    const time = normHHMM(day[m.id]);
    if (!time) return `<button class="meal-btn${m.required ? '' : ' optional'}" onclick="logMealNow('${m.id}')">${m.emoji} ${m.label}${m.required ? '' : ' <span>(optional)</span>'}</button>`;
    return `<div class="meal-btn logged"><span>${m.emoji} ${m.label}</span><input type="time" class="meal-time" value="${time}" onchange="editMealTime('${m.id}', this.value)"><button class="meal-clear" title="Undo" onclick="clearMeal('${m.id}')">×</button></div>`;
  }).join('');
}

// ── WEIGH-IN (Sundays) ──
async function logWeight() {
  const input = document.getElementById('weightInput');
  const kg = Math.round(parseFloat(input && input.value) * 10) / 10;
  if (!(kg > 20 && kg < 300)) { notify('⚠ Weigh-in', 'Enter kg, e.g. 56.4', 'var(--accent2)'); return; }
  const t = today(), log = (state.weightLog || []).filter(e => e.date !== t);
  log.push({ date: t, kg }); log.sort((a, b) => a.date.localeCompare(b.date));
  state.weightLog = log;
  await saveKV('weightLog', log);
  notify('⚖ Weigh-in', kg + ' kg', 'var(--accent3)');
  renderMinimumDay();
}

function weightHTML() {
  const log = (state.weightLog || []).filter(e => e && e.date && Number.isFinite(Number(e.kg)));
  const last = log[log.length - 1], prev = log[log.length - 2];
  const isSunday = new Date().getDay() === 0, loggedToday = last && last.date === today();
  let line = '';
  if (last) {
    const delta = prev ? Math.round((Number(last.kg) - Number(prev.kg)) * 10) / 10 : null;
    line = `<div class="weigh-last">Last weigh-in ${Number(last.kg)} kg (${fmtDate(last.date)})${delta != null ? ` · ${delta > 0 ? '+' : ''}${delta} kg vs previous` : ''}</div>`;
  }
  if (!isSunday) return line;
  return `<div class="weigh-row"><span>⚖ Sunday weigh-in</span><input type="number" step="0.1" id="weightInput" class="wake-input" placeholder="kg" value="${loggedToday ? Number(last.kg) : ''}"><button class="streak-btn wake-fix" onclick="logWeight()">${loggedToday ? 'UPDATE' : 'SAVE'}</button></div>${line}`;
}

// ── MINIMUM-DAY BADGE ──
function minimumDayChecks(date = today()) {
  const wake = state.wakeLog && state.wakeLog.date === date ? state.wakeLog
             : (state.wakeHistory || []).find(e => e.date === date);
  const meals = mealsFor(date);
  const mealCount = MEALS.filter(m => m.required && normHHMM(meals[m.id])).length;
  const daily = (state.dailyTasks || []).filter(t => t.date === date && t.done);
  // A task block's cat comes from its task's category (module/research ->
  // study, project/hackathon/career -> work, personal -> personal), so this
  // excludes personal tasks the same way the Tasks-tab check below does.
  const work = daily.some(t => t.cat === 'work' || t.cat === 'study')
    || (state.tasks || []).some(t => t.done && !t.failed && t.category !== 'personal' && localDateOf(t.completedAt) === date)
    || state.streaks.deepWork.history.includes(date);
  const healthIds = (typeof LIFE_DOMAINS !== 'undefined' ? LIFE_DOMAINS : []).filter(d => d.cat === 'health').map(d => d.id);
  const trained = healthIds.some(id => (state.lastDoneMap || {})[id] === date)
    || daily.some(t => t.cat === 'health')
    || state.streaks.exercise.history.includes(date);
  return [
    { id:'wake',  label:'Woke on time', ok: wakeCounts(wake), detail: wake ? wake.time : 'not logged' },
    { id:'meals', label:'3 meals',      ok: mealCount >= 3,   detail: mealCount + '/3' },
    { id:'work',  label:'1 work block', ok: work,             detail: work ? 'done' : 'not yet' },
    { id:'train', label:'Trained',      ok: trained,          detail: trained ? 'done' : 'not yet' },
  ];
}

function minimumDayStreak(history) {
  const set = new Set(history || []);
  let d = set.has(today()) ? today() : localYesterday(), n = 0;
  while (set.has(d)) { n++; d = dayOffset(d, -1); }
  return n;
}

// Keep the cached outcome for today in step with the live checks.
let _minDaySaving = false;
async function syncMinimumDay(met) {
  // Wait until today's daily tasks and last_done map are loaded, or a first
  // render would read 'not done' and drop a day that was already met.
  if (_minDaySaving || !currentUser || !Array.isArray(state.dailyTasks) || !state.lastDoneMap) return;
  const md = state.minimumDay || { count: 0, last_checked: null, history: [] };
  const t = today(), has = md.history.includes(t);
  if (met === has) return;
  const history = met ? [...md.history, t].sort() : md.history.filter(d => d !== t);
  state.minimumDay = { history, count: minimumDayStreak(history), last_checked: history[history.length - 1] || null };
  _minDaySaving = true;
  await db.from('habits').upsert({
    user_id: currentUser.id, habit_id: 'minimumDay',
    count: String(state.minimumDay.count), last_checked: state.minimumDay.last_checked, history
  }, { onConflict: 'user_id,habit_id' });
  _minDaySaving = false;
  if (met) notify('🏆 Minimum day!', 'All four done — games unlocked. Streak ' + state.minimumDay.count + '.', 'var(--success)');
}

function renderMinimumDay() {
  const el = document.getElementById('minimumDayCard');
  if (!el || !currentUser) return;
  const checks = minimumDayChecks(), met = checks.every(c => c.ok);
  syncMinimumDay(met);
  const history = (state.minimumDay && state.minimumDay.history) || [];
  const streak = minimumDayStreak(met ? [...new Set([...history, today()])] : history.filter(d => d !== today()));
  const dots = checks.map(c => `<div class="md-check ${c.ok ? 'ok' : ''}"><div class="md-dot"></div><div class="md-label">${c.label}</div><div class="md-detail">${esc(c.detail)}</div></div>`).join('');
  let week = '';
  for (let i = 6; i >= 0; i--) {
    const d = dayOffset(today(), -i), hit = d === today() ? met : history.includes(d);
    week += `<div class="md-week-dot ${hit ? 'hit' : ''} ${d === today() ? 'today' : ''}" title="${d}"></div>`;
  }
  el.innerHTML = `<div class="md-card ${met ? 'met' : ''}">
    <div class="md-head"><div class="md-title">${met ? '🏆 Minimum day — done' : 'Minimum day'}</div>
      <div class="md-streak"><b>${streak}</b> day streak</div></div>
    <div class="md-checks">${dots}</div>
    <div class="md-week"><span>last 7 days</span>${week}</div>
    <div class="small-section-label" style="margin:14px 0 8px">Meals today</div>
    <div class="meal-grid">${mealCardHTML()}</div>
    ${weightHTML()}
  </div>`;
}
