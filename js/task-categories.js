// ── TASK CATEGORIES ──
// Six built-in categories plus any the user adds, stored per user in the
// `habits` row `taskCategories` (last_checked = JSON [{id, label, emoji,
// color, bucket}]). `bucket` says what a category counts as elsewhere:
// 'study' or 'work' (a work block for the day generator's caps and the
// minimum-day work dot) or 'personal' (neither). Built-ins can't be removed.
// A task whose category is unknown (e.g. a custom one that was deleted)
// keeps it, shows a grey tag and counts as personal.

const BUILTIN_TASK_CATEGORIES = [
  { id:'module',    label:'Module',    emoji:'📚', bucket:'study' },
  { id:'research',  label:'Research',  emoji:'🔬', bucket:'study' },
  { id:'project',   label:'Project',   emoji:'🛠', bucket:'work' },
  { id:'hackathon', label:'Hackathon', emoji:'⚡',       bucket:'work' },
  { id:'career',    label:'Career',    emoji:'💼', bucket:'work' },
  { id:'personal',  label:'Personal',  emoji:'⭐',       bucket:'personal' },
];
const TASK_BUCKETS = { study:'Study', work:'Work', personal:'Personal' };
const TASK_CAT_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
let customTaskCategories = [];

function loadTaskCategoriesFromRow(row) {
  try {
    const parsed = JSON.parse(row.last_checked);
    if (Array.isArray(parsed)) customTaskCategories = parsed.filter(c => c && typeof c.id === 'string' && c.id
      && !BUILTIN_TASK_CATEGORIES.some(b => b.id === c.id));
  } catch (e) {}
}

async function saveTaskCategories() {
  setSyncStatus('syncing');
  const { error } = await db.from('habits').upsert({
    user_id: currentUser.id, habit_id: 'taskCategories',
    count: today(), last_checked: JSON.stringify(customTaskCategories), history: []
  }, { onConflict: 'user_id,habit_id' });
  setSyncStatus(error ? 'error' : 'synced');
  return !error;
}

function allTaskCategories() { return BUILTIN_TASK_CATEGORIES.concat(customTaskCategories); }
function taskCategoryIds()   { return allTaskCategories().map(c => c.id); }
function taskCategory(id) {
  return allTaskCategories().find(c => c.id === id)
    || { id, label: id || 'none', emoji: '', bucket: 'personal', unknown: true };
}
function taskCategoryBucket(id) {
  const b = taskCategory(id).bucket;
  return TASK_BUCKETS[b] ? b : 'personal';
}
function taskCategoryCountsAsWork(id) { return taskCategoryBucket(id) !== 'personal'; }

function taskCategoryTagHTML(id) {
  const c = taskCategory(id);
  if (!c.unknown && BUILTIN_TASK_CATEGORIES.some(b => b.id === id)) return `<span class="tag tag-${id}">${taskEsc(id)}</span>`;
  const color = TASK_CAT_COLOR_RE.test(c.color || '') ? c.color : '#8a8a9a';
  return `<span class="tag" style="border-color:${color}66;color:${color};background:${color}14" title="${c.unknown ? 'Unknown category' : 'Counts as ' + TASK_BUCKETS[taskCategoryBucket(id)]}">${taskEsc(c.label)}</span>`;
}

// <option>s for a category <select>. An unknown current value is kept as an
// option, so editing a task never silently changes its category.
function taskCategoryOptionsHTML(selected) {
  const cats = allTaskCategories();
  const opts = cats.map(c => `<option value="${taskEsc(c.id)}" ${c.id === selected ? 'selected' : ''}>${taskEsc((c.emoji ? c.emoji + ' ' : '') + c.label)}</option>`);
  if (selected && !cats.some(c => c.id === selected)) opts.push(`<option value="${taskEsc(selected)}" selected>${taskEsc(selected)} (unknown)</option>`);
  opts.push(`<option value="__new">＋ New category…</option>`);
  return opts.join('');
}

function fillTaskCategorySelect(selectId, selected) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  sel.innerHTML = taskCategoryOptionsHTML(selected ?? sel.value);
  sel.dataset.prev = sel.value;
  sel.onchange = () => onTaskCategorySelectChange(sel);
}

function onTaskCategorySelectChange(sel) {
  if (sel.value !== '__new') { sel.dataset.prev = sel.value; return; }
  sel.value = sel.dataset.prev || 'personal';
  openNewTaskCategoryForm(sel.id);
}

function slugTaskCategory(label) {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'category';
  let id = base, n = 2;
  while (taskCategoryIds().includes(id) || id === '__new') id = base + '-' + n++;
  return id;
}

function openNewTaskCategoryForm(selectId) {
  closeNewTaskCategoryForm();
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const form = document.createElement('div');
  form.id = 'newTaskCatForm';
  form.className = 'tcat-form';
  form.innerHTML = `
    <div class="tcat-form-title">NEW CATEGORY</div>
    <div class="form-row">
      <input class="form-input" id="ntcLabel" placeholder="Name, e.g. Club" maxlength="24" style="flex:2">
      <input class="form-input" id="ntcEmoji" placeholder="Emoji" maxlength="4" style="width:70px">
      <input type="color" id="ntcColor" value="#6ac8ff" class="tcat-color" title="Tag colour">
      <select class="form-select" id="ntcBucket" title="What it counts as">
        <option value="work">Counts as work</option>
        <option value="study">Counts as study</option>
        <option value="personal">Personal (not a work block)</option>
      </select>
    </div>
    <div class="tcat-hint">Work and study categories count toward the minimum-day work block and the day planner's work/study caps.</div>
    <div class="form-actions">
      <button class="btn-cancel" onclick="closeNewTaskCategoryForm()">Cancel</button>
      <button class="btn-save" onclick="submitNewTaskCategory('${selectId}')">ADD CATEGORY</button>
    </div>`;
  (sel.closest('.form-row') || sel).insertAdjacentElement('afterend', form);
  document.getElementById('ntcLabel').focus();
}
function closeNewTaskCategoryForm() { const f = document.getElementById('newTaskCatForm'); if (f) f.remove(); }

async function submitNewTaskCategory(selectId) {
  const label = document.getElementById('ntcLabel').value.trim();
  if (!label) { notify('⚠ Category', 'Give it a name', 'var(--accent2)'); return; }
  if (allTaskCategories().some(c => c.label.toLowerCase() === label.toLowerCase())) { notify('⚠ Category', label + ' already exists', 'var(--accent2)'); return; }
  const color = document.getElementById('ntcColor').value;
  const cat = {
    id: slugTaskCategory(label), label,
    emoji: document.getElementById('ntcEmoji').value.trim().slice(0, 4),
    color: TASK_CAT_COLOR_RE.test(color) ? color : '#6ac8ff',
    bucket: document.getElementById('ntcBucket').value,
  };
  customTaskCategories.push(cat);
  if (!(await saveTaskCategories())) { customTaskCategories = customTaskCategories.filter(c => c !== cat); notify('⚠ Category', 'Could not save', 'var(--danger)'); return; }
  closeNewTaskCategoryForm();
  ['taskCatInput', 'etCat'].forEach(id => { if (document.getElementById(id)) fillTaskCategorySelect(id, id === selectId ? cat.id : undefined); });
  notify('＋ Category added', cat.label + ' · counts as ' + TASK_BUCKETS[cat.bucket].toLowerCase(), 'var(--accent)');
  renderTaskCategoryManager();
  if (typeof renderTaskFilterBar === 'function') renderTaskFilterBar();
}

async function deleteTaskCategory(id) {
  const c = customTaskCategories.find(x => x.id === id);
  if (!c) return;
  const n = (state.tasks || []).filter(t => t.category === id).length;
  if (!confirm(`Delete category "${c.label}"?` + (n ? ` ${n} task${n === 1 ? '' : 's'} keep it as an unknown category and stop counting as ${TASK_BUCKETS[taskCategoryBucket(id)].toLowerCase()}.` : ''))) return;
  customTaskCategories = customTaskCategories.filter(x => x.id !== id);
  await saveTaskCategories();
  renderTasks();
}

async function setTaskCategoryBucket(id, bucket) {
  const c = customTaskCategories.find(x => x.id === id);
  if (!c || !TASK_BUCKETS[bucket]) return;
  c.bucket = bucket;
  await saveTaskCategories();
  renderTasks();
}

// Small panel in the Tasks tab listing every category and what it counts as.
function renderTaskCategoryManager() {
  const el = document.getElementById('taskCatManager');
  if (!el) return;
  const open = el.open;
  const rows = allTaskCategories().map(c => {
    const builtin = BUILTIN_TASK_CATEGORIES.includes(c);
    const bucket = builtin ? `<span class="tcat-bucket">${TASK_BUCKETS[c.bucket]}</span>`
      : `<select class="form-select tcat-bucket-sel" onchange="setTaskCategoryBucket('${taskEsc(c.id)}', this.value)">${Object.entries(TASK_BUCKETS).map(([k, v]) => `<option value="${k}" ${c.bucket === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
    return `<div class="tcat-row">${taskCategoryTagHTML(c.id)}<span class="tcat-emoji">${taskEsc(c.emoji || '')}</span>${bucket}${builtin ? '<span class="tcat-builtin">built-in</span>' : `<button class="task-del" onclick="deleteTaskCategory('${taskEsc(c.id)}')" title="Delete category">&#10005;</button>`}</div>`;
  }).join('');
  el.innerHTML = `<summary>Categories <span>${customTaskCategories.length} custom</span></summary>
    <div class="tcat-list">${rows}</div>
    <div class="tcat-hint">Work and study count toward the minimum-day work block; personal doesn't.</div>
    <button class="btn-add" style="margin-top:8px" onclick="openNewTaskCategoryFormFromManager()">+ NEW CATEGORY</button>`;
  el.open = open;
}
function openNewTaskCategoryFormFromManager() {
  const f = document.getElementById('addForm');
  if (!f.classList.contains('open')) toggleAddForm();
  openNewTaskCategoryForm('taskCatInput');
}
