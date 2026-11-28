// ── DAILY PLANNER + AUTO-GENERATOR ──
// Multi-select filter tags. Empty set = no filter (show everything).
// Within a group (status/priority/category) tags are OR'd; across groups AND'd —
// so "Study" + "High" shows high-priority study items, while "Study" + "Work"
// shows either.
let dailyFilters = new Set();
const DAILY_FILTER_GROUPS = {
  status:   ['pending', 'done'],
  priority: ['high'],
  cat:      ['study', 'work', 'health', 'personal', 'leisure', 'chore', 'other'],
};
let domainManagerOpen = false;

// ── DEFAULT DOMAINS ──
// Seeded into Supabase on first login. Edit via the ⚙ DOMAINS panel at runtime.
// To add new interests in the future: use the Domain Manager UI — no code needed.
//
// TEMPLATE (if you ever want to add via code):
// {
//   domain_id: 'unique_id',        // snake_case, no spaces
//   title: 'Display Name',
//   cat: 'work',                   // study | work | health | personal | leisure | chore | other
//   pri: 'medium',                 // high | medium | low
//   time_slot: '14:00',            // 24h
//   duration_mins: 60,
//   freq_days: 2,                  // 1=daily, 2=every 2 days, 7=weekly
//   base_priority: 6,              // 1–10
//   urgency_deadline_days: 7,
//   tags: ['tag1'],                // 'anchor' = always included
//   note: 'What to do'
// }

const DEFAULT_DOMAINS = [
  { domain_id:'morning_anchor',  title:'Morning Anchor',                  cat:'personal', pri:'high',   time_slot:'07:00', duration_mins:15,  freq_days:1, base_priority:9,  urgency_deadline_days:7,  tags:['habit','anchor'],      note:'Just the clock anchor for today\'s plan — the actual routine (Morning Card) and streak (Wake Up / Morning Routine) live in the Schedule and Streaks tabs.' },
  { domain_id:'night_protocol',  title:'Night Protocol',                  cat:'personal', pri:'high',   time_slot:'23:00', duration_mins:15,  freq_days:1, base_priority:9,  urgency_deadline_days:7,  tags:['habit','anchor'],      note:'Just the clock anchor for today\'s plan — the actual checklist lives in the Schedule tab\'s Night Protocol.' },
  { domain_id:'work_primary',    title:'Primary Job / Internship',        cat:'work',     pri:'high',   time_slot:'09:00', duration_mins:480, freq_days:1, base_priority:10, urgency_deadline_days:14, tags:['career'],              note:'Your main job or internship. Edit this in the Domains panel.' },
  { domain_id:'research',        title:'Research Project',                cat:'work',     pri:'high',   time_slot:'19:00', duration_mins:60,  freq_days:2, base_priority:8,  urgency_deadline_days:7,  tags:['research','career'],   note:'Describe your research thread here.' },
  { domain_id:'part_time_role',  title:'Part-Time / Assistant Role',      cat:'work',     pri:'medium', time_slot:'18:00', duration_mins:90,  freq_days:3, base_priority:7,  urgency_deadline_days:7,  tags:['career'],              note:'Any paid part-time work — pay rate, hours, supervisor.' },
  { domain_id:'finance',         title:'Finance & Stocks Study',          cat:'study',    pri:'medium', time_slot:'21:30', duration_mins:30,  freq_days:3, base_priority:5,  urgency_deadline_days:7,  tags:['wealth','learning'],   note:'Read 1 article or watch 1 video on markets/investing.' },
  { domain_id:'workout',         title:'Workout',                         cat:'health',   pri:'medium', time_slot:'07:15', duration_mins:45,  freq_days:2, base_priority:7,  urgency_deadline_days:7,  tags:['fitness'],             note:'Strength / bodyweight session. Log your sets.' },
  { domain_id:'running',         title:'Running',                         cat:'health',   pri:'medium', time_slot:'07:00', duration_mins:30,  freq_days:3, base_priority:6,  urgency_deadline_days:7,  tags:['fitness','cardio'],    note:'3–5km easy pace. Consistency > speed.' },
  { domain_id:'reading',         title:'Reading / Learning',              cat:'personal', pri:'low',    time_slot:'22:00', duration_mins:20,  freq_days:2, base_priority:4,  urgency_deadline_days:7,  tags:['growth'],              note:'Books, articles, anything that broadens you.' },
  { domain_id:'gaming',          title:'Gaming / Relax Block',            cat:'leisure',  pri:'low',    time_slot:'22:30', duration_mins:60,  freq_days:1, base_priority:3,  urgency_deadline_days:7,  tags:['rest','balance'],      note:'Protected downtime. No guilt. Hard cap 1hr on work days.' },
];

let LIFE_DOMAINS = [];

// ── SUPABASE DOMAIN STORAGE ──

async function loadDomains() {
  const { data, error } = await db
    .from('user_domains')
    .select('*')
    .eq('user_id', currentUser.id)
    .order('created_at', { ascending: true });

  if (error || !data || data.length === 0) {
    // First login — seed defaults
    await seedDefaultDomains();
    return;
  }
  LIFE_DOMAINS = data.map(dbRowToDomain);
}

async function seedDefaultDomains() {
  const rows = DEFAULT_DOMAINS.map(d => ({
    user_id:               currentUser.id,
    domain_id:             d.domain_id,
    title:                 d.title,
    cat:                   d.cat,
    pri:                   d.pri,
    time_slot:             d.time_slot,
    duration_mins:         d.duration_mins,
    freq_days:             d.freq_days,
    base_priority:         d.base_priority,
    urgency_deadline_days: d.urgency_deadline_days,
    tags:                  d.tags,
    note:                  d.note || '',
    detail_content:        d.detailContent || [],
  }));
  const { data, error } = await db.from('user_domains').insert(rows).select();
  if (!error && data) {
    LIFE_DOMAINS = data.map(dbRowToDomain);
  } else {
    // Fallback to in-memory defaults if insert fails
    LIFE_DOMAINS = DEFAULT_DOMAINS.map(d => ({ ...d }));
  }
}

function dbRowToDomain(row) {
  return {
    id:                    row.domain_id,
    _db_id:                row.id,         // Supabase UUID PK for deletes
    title:                 row.title,
    cat:                   row.cat,
    pri:                   row.pri,
    time:                  row.time_slot,
    duration:              row.duration_mins,
    freqDays:              row.freq_days,
    basePriority:          row.base_priority,
    urgencyDeadlineDays:   row.urgency_deadline_days,
    tags:                  row.tags || [],
    note:                  row.note || '',
    detailContent:         row.detail_content || [],
    isArchived:            row.is_archived || false,
    createdAt:             row.created_at || null,
  };
}

// Archived domains stay in LIFE_DOMAINS (still readable, still holding logs)
// but are excluded from scoring, generation, and the default domain list.
function activeDomains() {
  return LIFE_DOMAINS.filter(d => !d.isArchived);
}

async function setDomainArchived(id, archived) {
  const d = LIFE_DOMAINS.find(x => x.id === id);
  if (!d) return false;
  if (d.tags && d.tags.includes('anchor')) { notify('⚠ Cannot Archive', 'Anchor domains are core to the system', 'var(--accent2)'); return false; }
  if (!d._db_id) { notify('⚠ Error', 'Domain not synced yet — try again shortly', 'var(--accent2)'); return false; }
  setSyncStatus('syncing');
  const { error } = await db.from('user_domains').update({ is_archived: archived }).eq('id', d._db_id);
  if (error) { notify('⚠ Error', 'Could not update domain', 'var(--danger)'); setSyncStatus('error'); return false; }
  d.isArchived = archived;
  setSyncStatus('synced');
  return true;
}

async function addDomainToSupabase(domain) {
  const row = {
    user_id:               currentUser.id,
    domain_id:             domain.id,
    title:                 domain.title,
    cat:                   domain.cat,
    pri:                   domain.pri,
    time_slot:             domain.time,
    duration_mins:         domain.duration,
    freq_days:             domain.freqDays,
    base_priority:         domain.basePriority,
    urgency_deadline_days: domain.urgencyDeadlineDays || 7,
    tags:                  domain.tags || [],
    note:                  domain.note || '',
    detail_content:        domain.detailContent || [],
  };
  const { data, error } = await db.from('user_domains').insert(row).select().single();
  if (error) { notify('⚠ Error', 'Could not save domain', 'var(--danger)'); return false; }
  domain._db_id = data.id;
  return true;
}

async function removeDomainFromSupabase(domain) {
  if (domain._db_id) {
    await db.from('user_domains').delete().eq('id', domain._db_id);
  } else {
    // Fallback: delete by domain_id + user_id
    await db.from('user_domains').delete()
      .eq('user_id', currentUser.id)
      .eq('domain_id', domain.id);
  }
}

// lastDone also moves to Supabase (user_domain_progress table)
async function loadLastDoneMap() {
  const { data } = await db
    .from('user_domain_progress')
    .select('domain_id, last_done')
    .eq('user_id', currentUser.id);
  const map = {};
  if (data) data.forEach(r => { map[r.domain_id] = r.last_done; });
  state.lastDoneMap = map;
  return map;
}

async function recordDomainDone(domainId) {
  if (!domainId || !currentUser) return;
  const todayStr = today();
  // Upsert: update if exists, insert if not
  await db.from('user_domain_progress').upsert(
    { user_id: currentUser.id, domain_id: domainId, last_done: todayStr },
    { onConflict: 'user_id,domain_id' }
  );
  if (!state.lastDoneMap) state.lastDoneMap = {};
  state.lastDoneMap[domainId] = todayStr;
  renderMinimumDay();
}

// ── SCORING ENGINE ──

const DAILY_CATS = {
  study:    { label: '▸ STUDY',    cls: 'di-cat-study' },
  work:     { label: '▸ WORK',     cls: 'di-cat-work' },
  health:   { label: '▸ HEALTH',   cls: 'di-cat-health' },
  personal: { label: '▸ PERSONAL', cls: 'di-cat-personal' },
  leisure:  { label: '▸ LEISURE',  cls: 'di-cat-leisure' },
  chore:    { label: '▸ CHORE',    cls: 'di-cat-chore' },
  other:    { label: '▸ OTHER',    cls: 'di-cat-other' },
};

function scoreDomain(domain, lastDoneDate, urgencyDays) {
  let score = domain.basePriority * 10;
  // A never-done domain climbs the same overdue ramp as a done one, counted
  // from creation instead of last_done — otherwise it parks at a flat +20
  // forever (see decisions.md, 2026-09-14) while anything ticked even once
  // climbs past it, and it can never get ticked because it never surfaces.
  const anchorDate = lastDoneDate || domain.createdAt;
  if (anchorDate) {
    const daysSince = Math.floor((new Date(today()) - new Date(anchorDate)) / 86400000);
    score += Math.max(0, daysSince - domain.freqDays) * 8;
  } else {
    score += 20; // no last_done and no created_at (shouldn't happen) — fallback
  }
  const udl = domain.urgencyDeadlineDays || 7;
  if (urgencyDays != null && urgencyDays <= udl) {
    score += Math.max(0, udl - urgencyDays) * 5;
  }
  return score;
}

function buildUrgencyMap() {
  const map = {};
  if (!state.events) return map;
  state.events.forEach(ev => {
    if (!ev.date) return;
    const days = Math.ceil((new Date(ev.date) - new Date(today())) / 86400000);
    if (days < 0) return;
    const tl = (ev.title || '').toLowerCase();
    if (tl.includes('ctf') || tl.includes('hackathon'))
      map['cybersec']     = Math.min(map['cybersec']     ?? 9999, days);
    // Generic match: any domain whose title words appear in the event title
    // gets its urgency bumped — covers every domain, personal or not, without
    // hardcoding anyone's specific employer/project/collaborator names here.
    activeDomains().forEach(d => {
      const words = d.title.toLowerCase().split(/\s+/).filter(w => w.length > 3);
      if (words.some(w => tl.includes(w)))
        map[d.id] = Math.min(map[d.id] ?? 9999, days);
    });
  });
  return map;
}

// An event due soon has no domain to score against, but a deadline
// shouldn't wait for a recurring-habit slot to open up — so events compete
// on the same score scale as domains (4-7 days out) or bypass caps entirely
// (today, or <=3 days out), same as anchors do. Tasks are capped instead,
// see placeTaskBlocks().
// A task's block category comes from its task category's bucket (study /
// work / personal), built-in or user-defined: see task-categories.js.
const EVENT_TYPE_MAP = { exam:'study', class:'study', meeting:'work', deadline:'work', personal:'personal' };

function buildDeadlineCandidates() {
  const t = today();
  const existingSourceIds = new Set(
    (state.dailyTasks || [])
      .filter(dt => dt.date === t && dt.source_id)
      .map(dt => String(dt.source_id))
  );
  const candidates = [];

  // daily_tasks.pri uses the domain vocabulary (high/medium/low — see the
  // manual-add #di-pri dropdown), not tasks.priority's high/med/low.
  const normPri = p => p === 'med' ? 'medium' : (p || 'medium');

  // Tasks (overdue included) are not guaranteed and don't compete in
  // gap-fill: placeTaskBlocks() picks a capped few of them for the
  // deep-work windows. See decisions.md 2026-11-27.
  (state.tasks || []).forEach(tk => {
    if (tk.done || !tk.due || existingSourceIds.has(String(tk.id))) return;
    const daysUntil = Math.ceil((new Date(tk.due) - new Date(t)) / 86400000);
    if (daysUntil > 7) return;
    candidates.push({
      id: 'task_' + tk.id, title: tk.name,
      cat: taskCategoryBucket(tk.category),
      pri: normPri(tk.priority), time: null, endTime: null, duration: 45,
      note: tk.note || (daysUntil < 0 ? `Overdue — was due ${tk.due}` : `Due ${tk.due}`),
      due: tk.due, overdue: daysUntil < 0,
      sourceType: 'task', sourceId: tk.id,
    });
  });

  (state.events || []).forEach(ev => {
    if (!ev.date || existingSourceIds.has(String(ev.id))) return;
    const daysUntil = Math.ceil((new Date(ev.date) - new Date(t)) / 86400000);
    if (daysUntil < 0 || daysUntil > 7) return;
    const isToday = daysUntil === 0;
    // Today's calendar is a fact, not a suggestion — any event actually
    // happening today (class, exam, meeting, whatever) is guaranteed in
    // with its real time. A class/meeting on a *future* day isn't a
    // deadline and doesn't belong in today's plan at all — only an
    // upcoming exam/deadline is worth surfacing as a heads-up before it
    // arrives (renderCountdowns() already does the passive version of
    // this for every high-priority event, ≤14 days, on another tab).
    if (!isToday && ev.type !== 'exam' && ev.type !== 'deadline') return;
    const isHigh = ev.type === 'exam' || ev.priority === 'high';
    candidates.push({
      id: 'event_' + ev.id, title: ev.title,
      cat: EVENT_TYPE_MAP[ev.type] || 'work',
      pri: isHigh ? 'high' : (ev.priority === 'low' ? 'low' : 'medium'),
      time: isToday ? (ev.time || null) : null,
      endTime: isToday ? (ev.end_time || null) : null,
      duration: 60,
      note: ev.note || (ev.type ? ev.type.toUpperCase() : ''),
      guaranteed: isToday || daysUntil <= 3,
      score: (isHigh ? 80 : 50) + Math.max(0, 7 - daysUntil) * 5,
      sourceType: 'event', sourceId: ev.id,
    });
  });

  return candidates;
}

function addMinutesToTime(time, mins) {
  if (!time || !mins) return null;
  const [h, m] = time.split(':').map(Number);
  const total = ((h * 60 + m + mins) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function timeToMinutes(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
function minutesToTime(mins) {
  mins = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

// A plain minutes-of-day value sorts a small-hours time (e.g. Night
// Protocol set to 00:00, meaning "end of today") before the morning, which
// is backwards for anything meant to close out the day. Times before 4am
// are treated as belonging to the tail end of the day (+24h) instead of
// the start, matching how people actually set a midnight/small-hours block.
const DAY_ROLLOVER_HOUR = 4;
function daySortKey(time) {
  const mins = timeToMinutes(time);
  const h = Math.floor(mins / 60);
  return h < DAY_ROLLOVER_HOUR ? mins + 1440 : mins;
}

const MIN_GAP_MINUTES = 20;

// Free windows between today's timed blocks, bounded by the morning/night
// anchors — the day's natural start and end. Anchors are found by tag, not
// a hardcoded id, so this still works if they're ever renamed. Which anchor
// is "morning" vs "night" is decided by daySortKey, not raw clock time, so
// a night anchor set to 00:00 still counts as the later one.
function computeGaps(timedBlocks) {
  const anchors = timedBlocks.filter(d => d.tags && d.tags.includes('anchor') && d.time)
    .slice().sort((a, b) => daySortKey(a.time) - daySortKey(b.time));
  const morning = anchors[0];
  const night   = anchors[anchors.length - 1];
  if (!morning || !night || morning === night) return [];

  const dayEnd = daySortKey(night.time);
  const sorted = timedBlocks.filter(d => d.time)
    .slice().sort((a, b) => timeToMinutes(a.time) - timeToMinutes(b.time));

  const gaps = [];
  let cursor = timeToMinutes(morning.endTime || morning.time);
  for (const b of sorted) {
    const start = timeToMinutes(b.time);
    if (start - cursor >= MIN_GAP_MINUTES) gaps.push({ start: minutesToTime(cursor), minutes: start - cursor });
    cursor = Math.max(cursor, timeToMinutes(b.endTime || b.time));
  }
  if (dayEnd - cursor >= MIN_GAP_MINUTES) gaps.push({ start: minutesToTime(cursor), minutes: dayEnd - cursor });
  return gaps;
}

// Picks which modules a gap-filled "Module Reading" block can be about: every
// class-type event (±3 days) whose title starts with a module code (AB1234,
// ML004, ...), nearest first, deduped so each module appears once. Lets
// gap-fill place one Module Reading block per upcoming module instead of
// always the single nearest one. No match (e.g. a weekend with nothing
// within 3 days) returns an empty list, and gap-fill just skips the slot.
function resolveModuleReadingTargets(limit = 3) {
  const codeRe = /^[A-Z]{2,4}\d{3,4}/;
  const t = today();
  const seen = new Set();
  const targets = [];
  (state.events || [])
    .filter(ev => ev.type === 'class' && ev.date && codeRe.test(ev.title || ''))
    .map(ev => ({ ev, dayDiff: Math.abs(Math.ceil((new Date(ev.date) - new Date(t)) / 86400000)) }))
    .filter(c => c.dayDiff <= 3)
    .sort((a, b) => a.dayDiff - b.dayDiff)
    .forEach(c => {
      if (targets.length >= limit) return;
      const code = c.ev.title.match(codeRe)[0];
      if (seen.has(code)) return;
      seen.add(code);
      targets.push({ code, eventTitle: c.ev.title });
    });
  return targets;
}

// ── Task blocks ──
// Untimed tasks get at most TASK_BLOCK_CAP blocks a day, placed only inside
// the user's scheduleBlocks deep-work windows and spread across them. A 4th
// goes in only if some deep window would otherwise get no task at all. The
// rest stay in the Tasks tab.
const TASK_BLOCK_CAP = 3, TASK_BLOCK_CAP_IF_EMPTY_WINDOW = 4;
const TASK_PRI_RANK = { high: 0, medium: 1, low: 2 };

// Priority, then overdue, then earliest due date.
function rankTaskCandidates(cands) {
  return cands.slice().sort((a, b) =>
    ((TASK_PRI_RANK[a.pri] ?? 1) - (TASK_PRI_RANK[b.pri] ?? 1)) ||
    (Number(b.overdue) - Number(a.overdue)) ||
    String(a.due).localeCompare(String(b.due)));
}

// Free intervals inside each deep-work block, in daySortKey minutes. A deep
// block runs until the next schedule block starts (2h if it's the last one).
function deepWorkFreeIntervals(timedBlocks) {
  const blocks = resolvedScheduleBlocks().filter(b => b.time)
    .sort((a, b) => daySortKey(a.time) - daySortKey(b.time));
  const busy = timedBlocks.filter(d => d.time).map(d => {
    const s = daySortKey(d.time);
    let e = d.endTime ? daySortKey(d.endTime) : s;
    if (e < s) e += 1440;
    return [s, e];
  }).sort((a, b) => a[0] - b[0]);

  // Nothing is placed before the day starts: a deep window that opens before
  // the morning anchor ends (e.g. the wake target moved later) is cut to it.
  const anchors = timedBlocks.filter(d => d.tags && d.tags.includes('anchor') && d.time)
    .sort((a, b) => daySortKey(a.time) - daySortKey(b.time));
  const dayStart = anchors.length > 1 ? daySortKey(anchors[0].endTime || anchors[0].time) : -Infinity;

  const free = [];
  blocks.forEach((b, i) => {
    if (b.type !== 'deep') return;
    const start = Math.max(daySortKey(b.time), dayStart);
    const end = blocks[i + 1] ? daySortKey(blocks[i + 1].time) : start + 120;
    let cursor = start;
    for (const [s, e] of busy) {
      if (e <= cursor || s >= end) continue;
      if (s > cursor) free.push({ start: cursor, end: Math.min(s, end), win: i });
      cursor = Math.max(cursor, e);
    }
    if (end > cursor) free.push({ start: cursor, end, win: i });
  });
  return free;
}

// Free interval that fits `dur`, in the window holding the fewest task
// blocks so far (earliest first on a tie).
function pickTaskSlot(intervals, perWindow, dur) {
  return intervals.filter(iv => iv.end - iv.start >= dur)
    .sort((a, b) => ((perWindow[a.win] || 0) - (perWindow[b.win] || 0)) || (a.start - b.start))[0];
}

// Returns the task blocks to add. `alreadyPlanned` counts task rows already
// in today's plan, so regenerating can't push the day past the cap.
function placeTaskBlocks(taskCands, selected, alreadyPlanned = 0) {
  const ranked = rankTaskCandidates(taskCands);
  const intervals = deepWorkFreeIntervals(selected);
  const placed = [];
  // No deep-work blocks at all (schedule edited down): show the top few as
  // untimed reminders rather than hiding every deadline.
  if (!(scheduleBlocks || []).some(b => b.type === 'deep')) {
    return ranked.slice(0, Math.max(0, TASK_BLOCK_CAP - alreadyPlanned));
  }
  const perWindow = {}; // task blocks placed so far, by deep window
  for (const c of ranked) {
    const count = alreadyPlanned + placed.length;
    if (count >= TASK_BLOCK_CAP_IF_EMPTY_WINDOW) break;
    const dur = c.duration || 45;
    const slot = pickTaskSlot(intervals, perWindow, dur);
    // The 4th block is only for a deep window that has no task yet.
    if (count >= TASK_BLOCK_CAP && slot && (perWindow[slot.win] || 0) > 0) break;
    if (!slot) continue;
    placed.push({ ...c, time: minutesToTime(slot.start), endTime: minutesToTime(slot.start + dur) });
    perWindow[slot.win] = (perWindow[slot.win] || 0) + 1;
    slot.start += dur;
  }
  return placed;
}

// With a wake target set (habits row `wakeTarget`), the two anchor domains
// follow it instead of their fixed time_slot: the morning anchor sits at
// today's wake target, the night anchor 30 min before tonight's lights-out.
// Without one, the time_slots stand as before.
function anchorTimesFromWakeTarget(domains) {
  if (!(state.wakeTarget || []).length) return domains;
  const anchors = domains.filter(d => d.tags && d.tags.includes('anchor') && d.time)
    .sort((a, b) => daySortKey(a.time) - daySortKey(b.time));
  if (anchors.length < 2) return domains;
  const morning = anchors[0], night = anchors[anchors.length - 1];
  const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toLocaleDateString('en-CA'); })();
  const times = {
    [morning.id]: wakeTargetFor(today()),
    [night.id]: minToHHMM(hhmmToMin(lightsOutFor(tomorrow)) - NIGHT_REMINDER_LEAD_MINS),
  };
  return domains.map(d => times[d.id] ? { ...d, time: times[d.id] } : d);
}

function generateDailyPlan(lastDoneMap, urgencyMap, deadlineCandidates) {
  const MAX_STUDY = 3, MAX_WORK = 3;
  const allDomains = anchorTimesFromWakeTarget(activeDomains()).map(d => ({
    ...d, endTime: addMinutesToTime(d.time, d.duration),
    score: scoreDomain(d, lastDoneMap[d.id] || null, urgencyMap[d.id] ?? null)
  }));
  // A domain with no time_slot is "flexible" — it doesn't compete for a
  // fixed clock position, it fills free gaps between fixed/guaranteed
  // blocks instead (see the gap-fill pass below).
  const fixedDomains = allDomains.filter(d => d.time);
  const flexDomains  = allDomains.filter(d => !d.time);

  const isTask = c => c.sourceType === 'task';
  const taskCands  = (deadlineCandidates || []).filter(isTask);
  const guaranteed = (deadlineCandidates || []).filter(c => !isTask(c) && c.guaranteed);
  const competing  = (deadlineCandidates || []).filter(c => !isTask(c) && !c.guaranteed);
  // Untimed deadline candidates (a heads-up for an exam or deadline next
  // week; tasks are handled by placeTaskBlocks) have nowhere fixed to go either — they compete for
  // gaps the same way flexible domains do, instead of floating in the
  // list with no time at all.
  const flexPool = [...flexDomains, ...competing].sort((a, b) => b.score - a.score);
  const scored = fixedDomains.sort((a, b) => b.score - a.score);

  // A guaranteed item already carrying a real time (an event actually
  // happening today) keeps it as-is. One with no time (an upcoming
  // exam/deadline heads-up) still bypasses every cap below, same
  // reasoning as anchors — a due date doesn't care how many study blocks
  // are already scheduled — but it also gets first claim on gap-fill space
  // below, same as everything else that lands in today's plan, instead of
  // floating as a no-time reminder when a slot was actually available.
  const guaranteedTimed   = guaranteed.filter(d => d.time);
  const guaranteedUntimed = guaranteed.filter(d => !d.time).sort((a, b) => b.score - a.score);

  const selected = [];
  let studyCount = 0, workCount = 0, physCount = 0, leisureCount = 0;

  guaranteedTimed.forEach(d => { if (!selected.find(s => s.id === d.id)) selected.push(d); });

  // Anchors always first
  scored.filter(d => d.tags && d.tags.includes('anchor'))
    .forEach(d => { if (!selected.find(s => s.id === d.id)) selected.push(d); });

  // No flat cap on total item count here — the per-category caps above
  // (study/work/health) plus the day's actual clock time already bound how
  // much fits. A flat cap silently dropped low-scoring categories (like
  // personal) once enough guaranteed deadlines and anchors ate into its
  // budget, with no guarantee fallback to catch them the way health/leisure
  // have.
  for (const d of scored) {
    if (selected.find(s => s.id === d.id)) continue;
    if (d.cat === 'study'   && studyCount   >= MAX_STUDY) continue;
    if (d.cat === 'work'    && workCount    >= MAX_WORK)  continue;
    if (d.cat === 'health'  && physCount    >= 1)         continue;
    selected.push(d);
    if (d.cat === 'study')   studyCount++;
    if (d.cat === 'work')    workCount++;
    if (d.cat === 'health')  physCount++;
    if (d.cat === 'leisure') leisureCount++;
  }

  // Guarantees
  if (physCount === 0) {
    const p = scored.find(d => d.cat === 'health' && !selected.find(s => s.id === d.id));
    if (p) selected.push(p);
  }
  if (leisureCount === 0) {
    const l = scored.find(d => d.cat === 'leisure' && !selected.find(s => s.id === d.id));
    if (l) selected.push(l);
  }

  // Task blocks claim deep-work time before gap-fill sees it.
  const plannedTaskRows = (state.dailyTasks || [])
    .filter(dt => dt.date === today() && dt.source_type === 'task').length;
  placeTaskBlocks(taskCands, selected, plannedTaskRows).forEach(d => selected.push(d));

  // Gap-fill: pack each free window with as many candidates as fit, one
  // after another (each sized to its own duration, never stretched). No
  // category cap here — gap-fill only spends time nothing else claimed, so
  // the study/work balance the main loop protects isn't at stake. A
  // guaranteed-but-untimed deadline (guaranteedUntimed) always gets first
  // claim on a gap over anything in flexPool — it's forced into the plan
  // either way, so if a slot exists it should land on the clock instead of
  // showing as a bare no-time reminder. Module Reading is the one
  // repeatable flexPool item: instead of a single nearest-module block, it
  // can fill one slot per upcoming module (resolveModuleReadingTargets), so
  // a free day can carry reading for more than one class.
  const moduleTargets = resolveModuleReadingTargets();
  let moduleReadingUsed = 0;
  const guaranteedQueue = [...guaranteedUntimed];
  const gaps = computeGaps(selected.filter(d => d.time));
  for (const gap of gaps) {
    let cursor = gap.start;
    let remaining = gap.minutes;
    while (remaining >= MIN_GAP_MINUTES) {
      let candidate = guaranteedQueue.find(c => (c.duration || 45) <= remaining);
      const fromGuaranteed = !!candidate;
      if (!candidate) {
        candidate = flexPool.find(c => {
          if ((c.duration || 45) > remaining) return false;
          if (c.id === 'module_reading') return moduleReadingUsed < moduleTargets.length;
          return !selected.find(s => s.id === c.id);
        });
      }
      if (!candidate) break;
      const duration = Math.min(candidate.duration || 45, remaining);
      const filled = { ...candidate, time: cursor, endTime: addMinutesToTime(cursor, duration) };
      if (filled.id === 'module_reading') {
        const target = moduleTargets[moduleReadingUsed];
        filled.title = `Module Reading — ${target.code}`;
        filled.note = `Lecture material for ${target.eventTitle}`;
        moduleReadingUsed++;
      }
      selected.push(filled);
      if (fromGuaranteed) guaranteedQueue.splice(guaranteedQueue.indexOf(candidate), 1);
      cursor = addMinutesToTime(cursor, duration);
      remaining -= duration;
    }
  }

  // Anything guaranteed that never found a slot (gaps ran out before it did)
  // still has to be in the plan — it just falls back to a bare no-time
  // reminder, same as before this change, instead of being dropped.
  guaranteedQueue.forEach(d => { if (!selected.find(s => s.id === d.id)) selected.push(d); });

  selected.sort((a, b) => (a.time ? daySortKey(a.time) : 9999) - (b.time ? daySortKey(b.time) : 9999));
  return selected;
}

async function runDayGenerator() {
  const lastDoneMap = state.lastDoneMap || await loadLastDoneMap();
  const urgencyMap  = buildUrgencyMap();
  const deadlineCandidates = buildDeadlineCandidates();
  const plan        = generateDailyPlan(lastDoneMap, urgencyMap, deadlineCandidates);
  const rows = plan.map(d => ({
    user_id: currentUser.id, title: d.title, cat: d.cat, pri: d.pri,
    time: d.time || null, end_time: d.endTime || null, done: false, date: today(),
    note: d.note || null,
    domain_id: d.sourceType ? null : d.id,
    source_type: d.sourceType || null,
    source_id: d.sourceId || null,
  }));
  setSyncStatus('syncing');
  const { data, error } = await db.from('daily_tasks').insert(rows).select();
  if (error) { notify('⚠ Generator Error', 'Could not save plan', 'var(--danger)'); setSyncStatus('error'); return; }
  state.dailyTasks = [...(state.dailyTasks || []), ...data];
  setSyncStatus('synced');
  // Track last-generated date in Supabase too
  await db.from('user_domain_progress').upsert(
    { user_id: currentUser.id, domain_id: '__last_gen__', last_done: today() },
    { onConflict: 'user_id,domain_id' }
  );
  state.lastGenDate = today();
  notify('◈ Day Generated!', `${activeDomains().length} domains + ${deadlineCandidates.length} deadlines scored — ${plan.length} tasks`, 'var(--accent)');
  renderDaily();
}

async function rescoreAndRebuild() {
  const todayAuto   = (state.dailyTasks || []).filter(t => t.date === today() && (t.domain_id || t.source_type));
  const doneAutoIds = todayAuto.filter(t => t.done).map(t => t.domain_id).filter(Boolean);

  // Mark done domains as last-done today in Supabase
  for (const id of doneAutoIds) await recordDomainDone(id);

  // Delete only pending auto-tasks
  const pendingAuto = todayAuto.filter(t => !t.done);
  if (pendingAuto.length > 0) {
    setSyncStatus('syncing');
    for (const t of pendingAuto) await db.from('daily_tasks').delete().eq('id', t.id);
    state.dailyTasks = state.dailyTasks.filter(t => !pendingAuto.find(p => p.id === t.id));
    setSyncStatus('synced');
  }

  // Reset last-gen marker so generator runs fresh
  await db.from('user_domain_progress').upsert(
    { user_id: currentUser.id, domain_id: '__last_gen__', last_done: null },
    { onConflict: 'user_id,domain_id' }
  );
  state.lastGenDate = null;
  await runDayGenerator();
}

function checkAutoGenOffer() {
  const todayItems = (state.dailyTasks || []).filter(t => t.date === today());
  const banner = document.getElementById('di-gen-banner');
  if (!banner) return;
  banner.style.display = (todayItems.length === 0 && state.lastGenDate !== today()) ? 'block' : 'none';
}

// ── DOMAIN MANAGER UI ──

function toggleDomainManager() {
  domainManagerOpen = !domainManagerOpen;
  const panel = document.getElementById('di-domain-panel');
  if (!panel) return;
  panel.style.display = domainManagerOpen ? 'block' : 'none';
  if (domainManagerOpen) renderDomainManager();
}

let domainManagerShowArchived = false;

function toggleDomainManagerArchived() {
  domainManagerShowArchived = !domainManagerShowArchived;
  renderDomainManager();
}

async function archiveDomainFromManager(id) {
  if (!confirm('Archive this domain? It stops scoring and drops out of the day generator, but stays readable with its logs intact.')) return;
  const ok = await setDomainArchived(id, true);
  if (!ok) return;
  notify('🗄 Archived', 'Excluded from day generation', 'var(--muted)');
  renderDomainManager();
}

async function restoreDomainFromManager(id) {
  const ok = await setDomainArchived(id, false);
  if (!ok) return;
  notify('◈ Restored', 'Back in the day generator', 'var(--accent)');
  renderDomainManager();
}

function renderDomainManager() {
  const panel = document.getElementById('di-domain-panel');
  if (!panel) return;
  const catColors = {
    study:'var(--accent3)', work:'var(--accent)', health:'var(--success)',
    personal:'var(--accent4)', leisure:'var(--accent2)', chore:'var(--muted)', other:'var(--muted)'
  };
  const active = activeDomains();
  const archived = LIFE_DOMAINS.filter(d => d.isArchived);
  let html = `
    <div class="dm-header">
      <div class="dm-title">◈ Interest Domains <span style="color:var(--muted);font-size:10px">${active.length} active · synced to cloud</span></div>
      <div class="dm-subtitle">Add new interests anytime — stored in Supabase, synced across all your devices. Core anchors can't be removed.</div>
    </div>
    <div class="dm-list">
      ${active.map(d => `
        <div class="dm-item">
          <div class="dm-item-left">
            <div class="dm-item-title">${esc(d.title)}</div>
            <div class="dm-item-meta">
              <span style="color:${catColors[d.cat]||'var(--muted)'}; font-size:10px; font-family:var(--mono);">${d.cat.toUpperCase()}</span>
              <span class="dm-pill">every ${d.freqDays}d</span>
              <span class="dm-pill">priority ${d.basePriority}/10</span>
              ${d.time ? '' : '<span class="dm-pill">FLEXIBLE — fills gaps</span>'}
              ${d.tags && d.tags.includes('anchor') ? '<span class="dm-pill anchor">ANCHOR</span>' : ''}
            </div>
            ${d.note ? `<div class="dm-note">${esc(d.note)}</div>` : ''}
            <button class="dom-detail-link-btn" onclick="goToDomainsTab('${d.id}')">▸ view details / plan →</button>
          </div>
          ${!d.tags || !d.tags.includes('anchor')
            ? `<button class="dm-del" onclick="archiveDomainFromManager('${d.id}')" title="Archive — stop scoring, keep logs">🗄</button>`
            : '<span style="font-size:10px;color:var(--muted);font-family:var(--mono)">CORE</span>'}
        </div>
      `).join('')}
    </div>
    ${archived.length ? `
      <div class="dm-archived-toggle" onclick="toggleDomainManagerArchived()" style="cursor:pointer;font-size:10px;color:var(--muted);font-family:var(--mono);margin:10px 0">
        ${domainManagerShowArchived ? '▾' : '▸'} ${archived.length} archived
      </div>
      ${domainManagerShowArchived ? `<div class="dm-list">
        ${archived.map(d => `
          <div class="dm-item" style="opacity:.6">
            <div class="dm-item-left">
              <div class="dm-item-title">${esc(d.title)}</div>
              <div class="dm-item-meta">
                <span style="color:${catColors[d.cat]||'var(--muted)'}; font-size:10px; font-family:var(--mono);">${d.cat.toUpperCase()}</span>
                <span class="dm-pill">ARCHIVED</span>
              </div>
              <button class="dom-detail-link-btn" onclick="goToDomainsTab('${d.id}')">▸ view details / plan →</button>
            </div>
            <div style="display:flex;gap:6px">
              <button class="dm-del" onclick="restoreDomainFromManager('${d.id}')" title="Restore">↺</button>
              <button class="dm-del" onclick="removeDomain('${d.id}')" title="Delete permanently">✕</button>
            </div>
          </div>
        `).join('')}
      </div>` : ''}
    ` : ''}
    <div class="dm-add-section">
      <div class="dm-add-title">▸ Add New Interest</div>
      <div class="dm-add-row">
        <input class="form-input" id="dm-new-title" placeholder="e.g. Japanese Study, Guitar, Swimming..." style="flex:2;min-width:140px">
        <select class="form-select" id="dm-new-cat">
          <option value="study">Study</option>
          <option value="work">Work</option>
          <option value="health">Health</option>
          <option value="personal">Personal</option>
          <option value="leisure">Leisure</option>
          <option value="chore">Chore</option>
          <option value="other">Other</option>
        </select>
      </div>
      <div class="dm-add-row" style="margin-top:8px">
        <div style="display:flex;flex-direction:column;gap:3px;flex:1">
          <label style="font-size:9px;color:var(--muted);font-family:var(--mono)">EVERY X DAYS</label>
          <input class="form-input" id="dm-new-freq" type="number" min="1" max="30" value="2" style="width:100%">
        </div>
        <div style="display:flex;flex-direction:column;gap:3px;flex:1">
          <label style="font-size:9px;color:var(--muted);font-family:var(--mono)">PRIORITY (1–10)</label>
          <input class="form-input" id="dm-new-pri" type="number" min="1" max="10" value="5" style="width:100%">
        </div>
        <div style="display:flex;flex-direction:column;gap:3px;flex:1">
          <label style="font-size:9px;color:var(--muted);font-family:var(--mono)">TIME SLOT</label>
          <input class="form-input" id="dm-new-time" type="time" value="16:00" style="width:100%">
        </div>
        <div style="display:flex;flex-direction:column;gap:3px;flex:1">
          <label style="font-size:9px;color:var(--muted);font-family:var(--mono)">DURATION (min)</label>
          <input class="form-input" id="dm-new-dur" type="number" min="5" max="480" value="45" style="width:100%">
        </div>
      </div>
      <label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:10px;color:var(--muted);font-family:var(--mono)">
        <input type="checkbox" id="dm-new-flexible" onchange="document.getElementById('dm-new-time').disabled=this.checked">
        Flexible — fills free gaps between fixed blocks instead of a fixed time
      </label>
      <input class="form-input" id="dm-new-note" placeholder="What you do during this session (optional)" style="width:100%;margin-top:8px">
      <div class="form-actions" style="margin-top:10px">
        <button class="btn-save" onclick="addNewDomain()">+ ADD TO ALGORITHM</button>
      </div>
    </div>`;
  panel.innerHTML = html;
}

async function addNewDomain() {
  const title = document.getElementById('dm-new-title').value.trim();
  if (!title) { notify('⚠ Error', 'Domain name required', 'var(--accent2)'); return; }
  const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') + '_' + Date.now();
  const newDomain = {
    id, title,
    cat:                 document.getElementById('dm-new-cat').value,
    pri:                 'medium',
    time:                document.getElementById('dm-new-flexible').checked ? null : (document.getElementById('dm-new-time').value || '16:00'),
    duration:            parseInt(document.getElementById('dm-new-dur').value) || 45,
    freqDays:            parseInt(document.getElementById('dm-new-freq').value) || 2,
    basePriority:        parseInt(document.getElementById('dm-new-pri').value) || 5,
    urgencyDeadlineDays: 7,
    tags:                [],
    note:                document.getElementById('dm-new-note').value.trim() || '',
    detailContent:       [],
  };
  setSyncStatus('syncing');
  const ok = await addDomainToSupabase(newDomain);
  if (!ok) { setSyncStatus('error'); return; }
  LIFE_DOMAINS.push(newDomain);
  setSyncStatus('synced');
  const badge = document.getElementById('di-domain-count');
  if (badge) badge.textContent = activeDomains().length + ' domains';
  notify('◈ Domain Added', `"${title}" saved to cloud`, 'var(--accent)');
  renderDomainManager();
}

async function removeDomain(id) {
  const d = LIFE_DOMAINS.find(x => x.id === id);
  if (!d) return;
  if (d.tags && d.tags.includes('anchor')) { notify('⚠ Cannot Remove', 'Anchor domains are core to the system', 'var(--accent2)'); return; }
  if (!confirm(`Permanently delete "${d.title}"? This also removes its saved links, notes, checklists, and logs — this can't be undone.`)) return;
  setSyncStatus('syncing');
  await removeDomainFromSupabase(d);
  LIFE_DOMAINS = LIFE_DOMAINS.filter(x => x.id !== id);
  setSyncStatus('synced');
  const badge = document.getElementById('di-domain-count');
  if (badge) badge.textContent = activeDomains().length + ' domains';
  notify('◈ Removed', `"${d.title}" deleted from cloud`, 'var(--muted)');
  renderDomainManager();
}

// ── RENDER ──

function renderDaily() {
  const todayItems = (state.dailyTasks || []).filter(t => t.date === today());
  const total = todayItems.length;
  const done  = todayItems.filter(t => t.done).length;
  const high  = todayItems.filter(t => t.pri === 'high' && !t.done).length;
  const pct   = total ? Math.round((done / total) * 100) : 0;

  document.getElementById('di-stat-total').textContent = total;
  document.getElementById('di-stat-done').textContent  = done;
  document.getElementById('di-stat-high').textContent  = high;
  document.getElementById('di-stat-left').textContent  = total - done;

  const circ = 100.5;
  document.getElementById('di-ring-circle').style.strokeDashoffset = circ - (circ * pct / 100);
  document.getElementById('di-ring-text').textContent = pct + '%';

  const badge = document.getElementById('di-domain-count');
  if (badge) badge.textContent = activeDomains().length + ' domains';

  let list = todayItems.filter(dailyItemPassesFilters);
  document.querySelectorAll('.daily-filter-btn').forEach(b => {
    const f = b.dataset.filter;
    b.classList.toggle('active', f === 'all' ? dailyFilters.size === 0 : dailyFilters.has(f));
  });

  const PO = { high:0, medium:1, low:2 };
  list.sort((a,b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.time && b.time) return daySortKey(a.time) - daySortKey(b.time);
    if (a.time) return -1; if (b.time) return 1;
    return (PO[a.pri]||1) - (PO[b.pri]||1);
  });

  const container = document.getElementById('dailyList');
  if (list.length === 0) {
    container.innerHTML = `<div class="empty-state"><div>◈</div>${dailyFilters.size === 0 ? 'Hit ▸ GENERATE MY DAY to auto-plan.' : 'No tasks match this filter.'}</div>`;
    checkAutoGenOffer(); return;
  }
  checkAutoGenOffer();
  const pending  = list.filter(t => !t.done);
  const doneList = list.filter(t => t.done);
  let html = '';
  if (pending.length)  { html += `<div class="daily-section-label">To Do — ${pending.length}</div>`;                         pending.forEach(t => { html += dailyItemHTML(t); }); }
  if (doneList.length) { html += `<div class="daily-section-label" style="margin-top:20px">Completed — ${doneList.length}</div>`; doneList.forEach(t => { html += dailyItemHTML(t); }); }
  container.innerHTML = html;
}

function dailyItemHTML(t) {
  const cc = DAILY_CATS[t.cat] || DAILY_CATS.other;
  const nowMins = new Date().getHours()*60 + new Date().getMinutes();
  const isNow = t.time && (() => { const [h,m] = t.time.split(':').map(Number); return Math.abs(nowMins-(h*60+m)) <= 30; })();
  const timeStr = t.time  ? `<span class="di-time ${isNow?'now':''}">⏰ ${fmt12(t.time)}${t.end_time ? ' – ' + fmt12(t.end_time) : ''}</span>` : '';
  const noteStr = t.note  ? `<span class="di-note">${esc(t.note)}</span>` : '';
  const autoTag = t.domain_id ? `<span class="di-auto-tag">▸ AUTO</span>` : (t.source_type ? `<span class="di-auto-tag">▸ DEADLINE</span>` : '');
  const nowTag = isNow ? `<span class="di-now-tag">● NOW</span>` : '';
  const detailBtn = t.domain_id ? `<button class="dom-detail-link-btn" style="margin-top:4px" onclick="goToDomainsTab('${t.domain_id}')">▸ view details →</button>` : '';
  return `<div class="daily-item ${t.done?'di-done':''} ${isNow?'di-now':''}" data-pri="${t.pri}" id="di-${t.id}">
    <div class="di-check ${t.done?'checked':''}" onclick="toggleDaily('${t.id}',${t.done})">${t.done?'✓':''}</div>
    <div class="di-body">
      <div class="di-title">${esc(t.title)}</div>
      <div class="di-meta">
        <span class="di-cat ${cc.cls}">${cc.label}</span>
        ${timeStr}
        <span class="di-pri-label di-pri-${t.pri}">${t.pri}</span>
        ${autoTag}
        ${nowTag}
      </div>
      ${noteStr}
      ${detailBtn}
    </div>
    <div class="di-actions">
      <button class="di-del" onclick="deleteDaily('${t.id}')" title="Delete">✕</button>
    </div>
  </div>`;
}

function fmt12(t) {
  if (!t) return '';
  const [h,m] = t.split(':').map(Number);
  return `${h%12||12}:${String(m).padStart(2,'0')} ${h>=12?'PM':'AM'}`;
}
function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

function toggleDailyFilter(tag) {
  if (tag === 'all') dailyFilters.clear();
  else if (dailyFilters.has(tag)) dailyFilters.delete(tag);
  else dailyFilters.add(tag);
  renderDaily();
}

function dailyItemPassesFilters(t) {
  if (dailyFilters.size === 0) return true;
  return Object.values(DAILY_FILTER_GROUPS).every(tags => {
    const active = tags.filter(tag => dailyFilters.has(tag));
    if (active.length === 0) return true;
    return active.some(tag => {
      if (tag === 'pending') return !t.done;
      if (tag === 'done')    return t.done;
      if (tag === 'high')    return t.pri === 'high';
      return t.cat === tag;
    });
  });
}

async function addDailyTask() {
  const inp = document.getElementById('di-input');
  const title = inp.value.trim();
  if (!title) { notify('⚠ Error', 'Task name required', 'var(--accent2)'); return; }
  const task = {
    user_id: currentUser.id, title,
    time: document.getElementById('di-time').value || null,
    cat:  document.getElementById('di-cat').value,
    pri:  document.getElementById('di-pri').value,
    done: false, date: today(), domain_id: null
  };
  setSyncStatus('syncing');
  const { data, error } = await db.from('daily_tasks').insert(task).select().single();
  if (error) { notify('⚠ Error', 'Could not save', 'var(--danger)'); setSyncStatus('error'); return; }
  if (!state.dailyTasks) state.dailyTasks = [];
  state.dailyTasks.unshift(data);
  setSyncStatus('synced');
  inp.value = ''; document.getElementById('di-time').value = '';
  notify('◈ Added', title, 'var(--accent)');
  renderDaily();
}

async function toggleDaily(id, currentDone) {
  const t = state.dailyTasks.find(x => x.id == id);
  if (!t) return;
  setSyncStatus('syncing');
  const { error } = await db.from('daily_tasks').update({ done: !currentDone }).eq('id', id);
  if (error) { setSyncStatus('error'); return; }
  t.done = !currentDone;
  if (!currentDone) {
    notify('✓ Done!', t.title, 'var(--success)');
    if (t.domain_id) await recordDomainDone(t.domain_id);
    if (t.source_type === 'task' && t.source_id) await markSourceTaskDone(t.source_id);
  }
  setSyncStatus('synced');
  renderDaily();
  renderMinimumDay();
}

// A completed task-sourced daily item marks the real task done too — single
// source of truth, same reasoning as recordDomainDone for domain-sourced items.
// Event-sourced items have no `done` concept in the events table (no such
// column), so completing one only flips the daily_tasks row, same as a
// manually-added item.
async function markSourceTaskDone(taskId) {
  const completed_at = new Date().toISOString();
  await db.from('tasks').update({ done: true, completed_at }).eq('id', taskId).eq('user_id', currentUser.id);
  const task = (state.tasks || []).find(x => x.id === taskId);
  if (task) { task.done = true; task.completedAt = completed_at; }
  if (typeof renderTasks === 'function') renderTasks();
}

async function deleteDaily(id) {
  setSyncStatus('syncing');
  await db.from('daily_tasks').delete().eq('id', id);
  state.dailyTasks = (state.dailyTasks || []).filter(x => x.id != id);
  setSyncStatus('synced');
  renderDaily();
}

async function loadDailyTasks() {
  // Load tasks
  const { data: tasks } = await db.from('daily_tasks').select('*')
    .eq('user_id', currentUser.id).eq('date', today())
    .order('created_at', { ascending: false });
  state.dailyTasks = tasks || [];

  // Load domains from Supabase
  await loadDomains();

  // Load last-done map + last-gen date from Supabase
  const { data: progress } = await db.from('user_domain_progress').select('domain_id, last_done').eq('user_id', currentUser.id);
  state.lastDoneMap = {};
  state.lastGenDate = null;
  if (progress) {
    progress.forEach(r => {
      if (r.domain_id === '__last_gen__') state.lastGenDate = r.last_done;
      else state.lastDoneMap[r.domain_id] = r.last_done;
    });
  }

  renderDaily();
  renderMinimumDay();
  checkAutoGenOffer();
}

document.addEventListener('DOMContentLoaded', () => {
  const inp = document.getElementById('di-input');
  if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter') addDailyTask(); });
});
