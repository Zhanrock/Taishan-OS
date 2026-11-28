// ── TASKS: FILTER CHIPS, SUMMARY PANEL, SEMESTER DATES ──
// Filters combine: one time range AND any of the chosen categories AND any of
// the chosen priorities AND any of the chosen statuses. An empty group means
// "no constraint". Filters persist per user in localStorage (convenience
// only, so every access is wrapped). Semester dates are a per-user setting
// in the habits KV store (habit_id 'semesters'), never hardcoded.

// Category list: built-ins plus the user's own, see task-categories.js.
const TASK_RANGES = [
  ['all', 'All dates'], ['overdue', 'Overdue'], ['today', 'Today'], ['week', 'This week'],
  ['next7', 'Next 7 days'], ['month', 'This month'], ['semester', 'This semester'], ['custom', 'Custom'],
];
const TASK_PRIOS = [['high', 'High'], ['med', 'Medium'], ['low', 'Low']];
const TASK_STATUSES = [['open', 'Open'], ['done', 'Done'], ['failed', 'Failed']];

let taskFilters = null, taskFiltersUser = null;
let semesters = []; // [{ name, start, end }] ISO dates; end may be ''

function taskEsc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ── date helpers (local calendar dates as YYYY-MM-DD) ──
function isoAddDays(iso, n) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); }
// Weeks run Monday to Sunday, so on Sunday "this week" is the week being reviewed.
function weekStartISO(iso) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.toLocaleDateString('en-CA'); }
function localDateOf(ts) { return ts ? new Date(ts).toLocaleDateString('en-CA') : null; }
function fmtShort(iso) { const [, m, d] = iso.split('-'); return `${d}/${m}`; }

// ── persistence ──
function taskFilterKey() { return 'taishan_taskFilters_' + (currentUser ? currentUser.id : 'guest'); }
function defaultTaskFilters() { return { range: 'all', from: '', to: '', cats: [], pris: [], statuses: [] }; }
function loadTaskFilters() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(taskFilterKey()) || 'null'); } catch (e) { saved = null; }
  taskFilters = { ...defaultTaskFilters(), ...(saved && typeof saved === 'object' ? saved : {}) };
  ['cats', 'pris', 'statuses'].forEach(k => { if (!Array.isArray(taskFilters[k])) taskFilters[k] = []; });
  taskFiltersUser = currentUser ? currentUser.id : null;
}
function saveTaskFilters() {
  try { localStorage.setItem(taskFilterKey(), JSON.stringify(taskFilters)); } catch (e) { /* private mode etc. */ }
}

// ── semesters ──
function loadSemestersFromRow(row) {
  try { const p = JSON.parse(row.last_checked); if (Array.isArray(p)) semesters = p; } catch (e) {}
}
async function saveSemesters() {
  setSyncStatus('syncing');
  const { error } = await db.from('habits').upsert({
    user_id: currentUser.id, habit_id: 'semesters',
    count: today(), last_checked: JSON.stringify(semesters), history: []
  }, { onConflict: 'user_id,habit_id' });
  setSyncStatus(error ? 'error' : 'synced');
}
// The semester covering `iso`. A blank end runs until the day before the next
// semester starts (or open-ended if there is none).
function semesterRangeFor(iso) {
  const list = semesters.filter(s => s.start).slice().sort((a, b) => a.start.localeCompare(b.start));
  for (let i = 0; i < list.length; i++) {
    const s = list[i], next = list[i + 1];
    const end = s.end || (next ? isoAddDays(next.start, -1) : '9999-12-31');
    if (s.start <= iso && iso <= end) return { name: s.name, from: s.start, to: end };
  }
  return null;
}

// ── filtering ──
function rangeBounds(range) {
  const t = today();
  if (range === 'today') return [t, t];
  if (range === 'week') { const ws = weekStartISO(t); return [ws, isoAddDays(ws, 6)]; }
  if (range === 'next7') return [t, isoAddDays(t, 6)];
  if (range === 'month') {
    const [y, m] = t.split('-').map(Number);
    return [`${t.slice(0, 7)}-01`, new Date(y, m, 0).toLocaleDateString('en-CA')];
  }
  if (range === 'semester') { const s = semesterRangeFor(t); return s ? [s.from, s.to] : null; }
  if (range === 'custom') return [taskFilters.from || '0000-01-01', taskFilters.to || '9999-12-31'];
  return null;
}
function taskStatus(t) { return t.failed ? 'failed' : t.done ? 'done' : 'open'; }
function isOverdue(t) { return !t.done && t.due && t.due < today(); }

function taskMatchesFilters(t) {
  const f = taskFilters;
  if (f.cats.length && !f.cats.includes(t.category)) return false;
  if (f.pris.length && !f.pris.includes(t.priority)) return false;
  if (f.statuses.length && !f.statuses.includes(taskStatus(t))) return false;
  if (f.range === 'all') return true;
  if (f.range === 'overdue') return isOverdue(t);
  const b = rangeBounds(f.range);
  if (!b || !t.due) return false;
  return t.due >= b[0] && t.due <= b[1];
}
function taskFiltersActive() {
  const f = taskFilters;
  return f.range !== 'all' || f.cats.length || f.pris.length || f.statuses.length;
}

function setTaskRange(r) { taskFilters.range = r; saveTaskFilters(); renderTasks(); }
function toggleTaskFilter(group, val) {
  const arr = taskFilters[group];
  const i = arr.indexOf(val);
  if (i >= 0) arr.splice(i, 1); else arr.push(val);
  saveTaskFilters(); renderTasks();
}
function clearTaskFilters() { taskFilters = defaultTaskFilters(); saveTaskFilters(); renderTasks(); }
// Summary tiles jump straight to the matching filter.
function applyTaskShortcut(range, statuses) {
  taskFilters = { ...defaultTaskFilters(), range, statuses };
  saveTaskFilters(); renderTasks();
  const bar = document.getElementById('taskFilterBar');
  if (bar) bar.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderTaskFilterBar() {
  const el = document.getElementById('taskFilterBar');
  if (!el) return;
  const f = taskFilters;
  const prevSem = el.querySelector('.tf-sem');
  const semOpen = prevSem ? prevSem.open : false;
  const chip = (on, label, onclick) =>
    `<button type="button" class="tf-chip${on ? ' on' : ''}" aria-pressed="${on}" onclick="${onclick}">${label}</button>`;
  const sem = semesterRangeFor(today());
  let rangeNote = '';
  if (f.range === 'semester') {
    rangeNote = sem
      ? `${taskEsc(sem.name || 'Semester')}: ${fmtDate(sem.from)} – ${sem.to === '9999-12-31' ? 'open-ended' : fmtDate(sem.to)}`
      : 'No semester covers today. Add its dates under Semester dates below.';
  }
  el.innerHTML = `
    <div class="tf-group"><span class="tf-label">WHEN</span>${TASK_RANGES.map(([k, l]) => chip(f.range === k, l, `setTaskRange('${k}')`)).join('')}</div>
    ${f.range === 'custom' ? `<div class="tf-custom">
      <input class="form-input" id="tfFrom" type="text" readonly data-optional="1" data-iso="${f.from}" value="${f.from ? fmtDate(f.from) : ''}" placeholder="from">
      <span class="tf-label">to</span>
      <input class="form-input" id="tfTo" type="text" readonly data-optional="1" data-iso="${f.to}" value="${f.to ? fmtDate(f.to) : ''}" placeholder="to">
    </div>` : ''}
    ${rangeNote ? `<div class="tf-note">${rangeNote}</div>` : ''}
    <div class="tf-group"><span class="tf-label">CATEGORY</span>${taskCategoryIds().map(c => chip(f.cats.includes(c), taskCategory(c).label.toLowerCase(), `toggleTaskFilter('cats','${taskEsc(c)}')`)).join('')}</div>
    <div class="tf-group"><span class="tf-label">PRIORITY</span>${TASK_PRIOS.map(([k, l]) => chip(f.pris.includes(k), l, `toggleTaskFilter('pris','${k}')`)).join('')}</div>
    <div class="tf-group"><span class="tf-label">STATUS</span>${TASK_STATUSES.map(([k, l]) => chip(f.statuses.includes(k), l, `toggleTaskFilter('statuses','${k}')`)).join('')}
      ${taskFiltersActive() ? `<button type="button" class="tf-clear" onclick="clearTaskFilters()">clear all</button>` : ''}</div>
    <details class="tf-sem"${semOpen || (f.range === 'semester' && !sem) ? ' open' : ''}>
      <summary class="tf-label">SEMESTER DATES</summary>
      <div id="semEditor"></div>
    </details>`;
  if (f.range === 'custom') {
    [['tfFrom', 'from'], ['tfTo', 'to']].forEach(([id, key]) => {
      initDatePicker(id);
      document.getElementById(id).addEventListener('change', e => {
        taskFilters[key] = e.target.dataset.iso || ''; saveTaskFilters(); renderTasks();
      });
    });
  }
  renderSemesterEditor();
}

function renderSemesterEditor() {
  const el = document.getElementById('semEditor');
  if (!el) return;
  el.innerHTML = semesters.map((s, i) => `
    <div class="sem-row">
      <input class="form-input" id="semName${i}" value="${taskEsc(s.name)}" placeholder="Name, e.g. Sem 2">
      <input class="form-input" id="semStart${i}" type="text" readonly data-iso="${s.start || ''}" value="${s.start ? fmtDate(s.start) : ''}" placeholder="start">
      <input class="form-input" id="semEnd${i}" type="text" readonly data-optional="1" data-iso="${s.end || ''}" value="${s.end ? fmtDate(s.end) : ''}" placeholder="end (optional)">
      <button type="button" class="task-del" onclick="removeSemester(${i})" title="Remove">&#10005;</button>
    </div>`).join('') +
    `<button type="button" class="tf-chip" onclick="addSemester()">+ semester</button>
     <div class="tf-note">A blank end runs until the next semester starts.</div>`;
  semesters.forEach((s, i) => {
    document.getElementById('semName' + i).addEventListener('change', e => { semesters[i].name = e.target.value.trim(); saveSemesters(); renderTasks(); });
    [['semStart', 'start'], ['semEnd', 'end']].forEach(([p, key]) => {
      initDatePicker(p + i);
      document.getElementById(p + i).addEventListener('change', e => { semesters[i][key] = e.target.dataset.iso || ''; saveSemesters(); renderTasks(); });
    });
  });
}
function addSemester() { semesters.push({ name: '', start: today(), end: '' }); saveSemesters(); renderTasks(); }
function removeSemester(i) { semesters.splice(i, 1); saveSemesters(); renderTasks(); }

// ── summary panel ──
function weekCompletion(ws) {
  // Share of tasks due that week (up to today) that were done rather than
  // left open or failed. Keyed on due date, so it works for weeks before
  // completed_at existed.
  const we = isoAddDays(ws, 6), t = today();
  const due = state.tasks.filter(x => x.due && x.due >= ws && x.due <= we && x.due <= t);
  const done = due.filter(x => x.done && !x.failed).length;
  return { ws, total: due.length, done, rate: due.length ? done / due.length : null };
}

function renderTaskSummary(mountId) {
  const el = document.getElementById(mountId);
  if (!el) return;
  const tasks = state.tasks || [];
  const t = today(), ws = weekStartISO(t), we = isoAddDays(ws, 6), n7 = isoAddDays(t, 6);
  const inWeek = ts => { const d = localDateOf(ts); return d && d >= ws && d <= we; };

  const doneWeek   = tasks.filter(x => x.done && !x.failed && inWeek(x.completedAt)).length;
  const failedWeek = tasks.filter(x => x.failed && inWeek(x.failedAt)).length;
  const overdue    = tasks.filter(isOverdue);
  const dueNext7   = tasks.filter(x => !x.done && x.due && x.due >= t && x.due <= n7).length;
  const unknown    = tasks.filter(x => (x.failed ? !x.failedAt : x.done && !x.completedAt)).length;

  const weeks = [];
  for (let k = 7; k >= 0; k--) weeks.push(weekCompletion(isoAddDays(ws, -7 * k)));
  const bars = weeks.map((w, i) => {
    const pct = w.rate === null ? null : Math.round(w.rate * 100);
    const tip = `Week of ${fmtShort(w.ws)}: ` + (w.total ? `${w.done}/${w.total} done (${pct}%)` : 'nothing due');
    const last = i === weeks.length - 1;
    return `<div class="tsum-bar-col" title="${tip}" aria-label="${tip}" role="img">
      <div class="tsum-bar-val">${last && pct !== null ? pct + '%' : ''}</div>
      <div class="tsum-bar-track">${pct === null ? '<div class="tsum-bar-none">–</div>' : `<div class="tsum-bar" style="height:${Math.max(pct, 2)}%"></div>`}</div>
      <div class="tsum-bar-lbl">${fmtShort(w.ws)}</div>
    </div>`;
  }).join('');
  const table = `<details class="tsum-table"><summary>table</summary><table>
    <tr><th>Week of</th><th>Done</th><th>Due</th><th>Rate</th></tr>
    ${weeks.map(w => `<tr><td>${fmtDate(w.ws)}</td><td>${w.done}</td><td>${w.total}</td><td>${w.rate === null ? '–' : Math.round(w.rate * 100) + '%'}</td></tr>`).join('')}
  </table></details>`;

  const catIds = taskCategoryIds();
  const openByCat = catIds.map(c => [c, tasks.filter(x => !x.done && x.category === c).length]).filter(([c, n]) => n || BUILTIN_TASK_CATEGORIES.some(b => b.id === c));
  const otherOpen = tasks.filter(x => !x.done && !catIds.includes(x.category)).length;
  const maxCat = Math.max(1, ...openByCat.map(([, n]) => n), otherOpen);
  const catRows = [...openByCat, ...(otherOpen ? [['other', otherOpen]] : [])].map(([c, n]) =>
    `<div class="tsum-cat-row">${c === 'other' ? '<span class="tag">other</span>' : taskCategoryTagHTML(c)}
      <div class="tsum-cat-track"><div class="tsum-cat-fill" style="width:${n / maxCat * 100}%"></div></div>
      <span class="tsum-num-sm">${n}</span></div>`).join('');

  const oldest = overdue.slice().sort((a, b) => a.due.localeCompare(b.due)).slice(0, 5);
  const oldRows = oldest.length ? oldest.map(x => {
    const days = Math.round((new Date(t) - new Date(x.due)) / 86400000);
    return `<div class="tsum-od-row">
      <div class="tsum-od-body"><div class="tsum-od-name">${taskEsc(x.name)}</div>
        <div class="task-meta">${taskCategoryTagHTML(x.category)}<span class="task-due urgent">${days}d overdue · was due ${fmtDate(x.due)}</span></div></div>
      <div class="tsum-od-actions">
        <button type="button" class="tsum-act" onclick="toggleTask('${x.id}',false)" title="Mark done">&#10003; done</button>
        <button type="button" class="task-fail" onclick="failTask('${x.id}')" title="Archive as failed">FAIL</button>
        <button type="button" class="tsum-act" onclick="moveTaskNextWeek('${x.id}')" title="Set due date to 7 days from today">+1 wk</button>
      </div></div>`;
  }).join('') : '<div class="tf-note">Nothing overdue.</div>';

  const isSunday = new Date().getDay() === 0;
  el.innerHTML = `
    <div class="tsum-head">${isSunday ? '<span class="tsum-review">WEEKLY REVIEW</span>' : ''}This week <span>${fmtDate(ws)} – ${fmtDate(we)}</span></div>
    <div class="tsum-tiles">
      <div class="tsum-tile"><div class="tsum-num">${doneWeek}</div><div class="tsum-lbl">done</div></div>
      <div class="tsum-tile"><div class="tsum-num">${failedWeek}</div><div class="tsum-lbl">failed</div></div>
      <button type="button" class="tsum-tile link" onclick="applyTaskShortcut('overdue',[])"><div class="tsum-num${overdue.length ? ' warn' : ''}">${overdue.length}</div><div class="tsum-lbl">overdue</div></button>
      <button type="button" class="tsum-tile link" onclick="applyTaskShortcut('next7',['open'])"><div class="tsum-num">${dueNext7}</div><div class="tsum-lbl">due next 7 days</div></button>
    </div>
    ${unknown ? `<div class="tf-note">${unknown} closed task${unknown === 1 ? '' : 's'} from before completion dates were tracked: date unknown, not counted above.</div>` : ''}
    <div class="tsum-grid">
      <div class="tsum-card"><div class="tsum-card-title">Completion rate, last 8 weeks <span>done ÷ due that week</span></div>
        <div class="tsum-bars">${bars}</div>${table}</div>
      <div class="tsum-card"><div class="tsum-card-title">Open by category</div>${catRows}</div>
    </div>
    <div class="tsum-card"><div class="tsum-card-title">Oldest overdue</div>${oldRows}</div>`;
}

async function moveTaskNextWeek(id) {
  const due = isoAddDays(today(), 7);
  setSyncStatus('syncing');
  const { error } = await db.from('tasks').update({ due }).eq('id', id).eq('user_id', currentUser.id);
  if (error) { setSyncStatus('error'); return; }
  const t = state.tasks.find(x => x.id === id);
  if (t) t.due = due;
  setSyncStatus('synced');
  notify('↻ Moved', `Due ${fmtDate(due)}`, 'var(--accent)');
  renderTasks();
}
