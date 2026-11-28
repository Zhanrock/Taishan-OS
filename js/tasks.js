// \u2500\u2500 TASKS \u2500\u2500
let editingTaskId = null;

function renderTasks() {
  const tasks = state.tasks, pending = tasks.filter(t => !t.done).length;
  document.getElementById('taskCount').textContent = pending + ' pending';
  const hp = tasks.filter(t => !t.done && t.priority==='high')[0] || tasks.filter(t => !t.done)[0];
  document.getElementById('pinnedTask').innerHTML = hp ? taskHTML(hp) : '<div class="empty-state"><div>\u2713</div>No pending tasks!</div>';
  if (!taskFilters || taskFiltersUser !== (currentUser && currentUser.id)) loadTaskFilters();
  renderTaskSummary('taskSummary');
  renderTaskSummary('reviewTaskSummary');
  renderTaskFilterBar();
  renderTaskCategoryManager();
  // With a status filter set, failed tasks show in the main list like any
  // other match and the separate Failed archive is hidden.
  const statusFiltered = taskFilters.statuses.length > 0;
  const shown = tasks.filter(taskMatchesFilters);
  const failed = statusFiltered ? [] : shown.filter(t => t.failed);
  const sorted = shown.filter(t => statusFiltered || !t.failed).sort((a,b) => {
    if (a.done!==b.done) return a.done?1:-1;
    if ((a.due||'z')!==(b.due||'z')) return (a.due||'z')<(b.due||'z')?-1:1;
    const po={high:0,med:1,low:2};
    return po[a.priority]-po[b.priority];
  });
  document.getElementById('taskList').innerHTML = sorted.length
    ? sorted.map(taskHTML).join('')
    : taskFiltersActive()
      ? '<div class="empty-state"><div>\u2736</div>No tasks match these filters.</div>'
      : '<div class="empty-state"><div>\u2736</div>No tasks yet. Add one above.</div>';
  document.getElementById('failedArchive').style.display = failed.length ? '' : 'none';
  document.getElementById('failedCount').textContent = '(' + failed.length + ')';
  document.getElementById('failedList').innerHTML = failed.map(taskHTML).join('');
  updateStats();
  if (editingTaskId) _injectTaskEditForm(editingTaskId);
}

function taskHTML(t) {
  const pClass = t.priority==='high'?'p-high':t.priority==='med'?'p-med':'p-low';
  let dueStr = '', overdue = false;
  if (t.failed) dueStr = `<span class="task-due urgent">FAILED${t.due?' · was due '+fmtDate(t.due):''}</span>`;
  else if (t.due) {
    const diff = Math.ceil((new Date(t.due)-new Date(today()))/86400000);
    overdue = diff<0 && !t.done;
    if(diff<0) dueStr=`<span class="task-due urgent">OVERDUE</span>`;
    else if(diff===0) dueStr=`<span class="task-due urgent">DUE TODAY</span>`;
    else if(diff<=3) dueStr=`<span class="task-due urgent">${diff}d left</span>`;
    else dueStr=`<span class="task-due">due ${fmtDate(t.due)}</span>`;
  }
  const check = t.failed
    ? `<div class="task-check failed-mark">\u2715</div>`
    : `<div class="task-check ${t.done?'checked':''}" onclick="toggleTask('${t.id}',${t.done})">${t.done?'\u2713':''}</div>`;
  return `<div class="task-item ${t.failed?'failed':t.done?'done':''}" id="task-${t.id}">
    ${check}
    <div class="task-body">
      <div class="task-name">${taskEsc(t.name)}</div>
      <div class="task-meta">
        ${taskCategoryTagHTML(t.category)}
        ${dueStr}
        ${t.note?`<span style="font-size:10px;color:var(--muted);font-family:var(--mono);word-break:break-all">${taskEsc(t.note)}</span>`:''}
      </div>
    </div>
    <div class="task-actions">
      <div class="task-priority ${pClass}"></div>
      <div class="task-action-btns">
        ${overdue?`<button class="task-fail" onclick="failTask('${t.id}')" title="I didn't do it — archive as failed">FAIL</button>`:''}
        ${t.failed?`<button class="task-del" onclick="restoreTask('${t.id}')" title="Restore to pending">&#8634;</button>`:`<button class="task-del" onclick="openEditTask('${t.id}')" title="Edit">&#9999;</button>`}
        <button class="task-del" onclick="deleteTask('${t.id}')">&#10005;</button>
      </div>
    </div>
  </div>`;
}

function openEditTask(id) {
  const wasOpen = editingTaskId === id;
  _removeTaskEditForm();
  if (wasOpen) return;
  editingTaskId = id;
  _injectTaskEditForm(id);
}

function _removeTaskEditForm() {
  closeNewTaskCategoryForm();
  const old = document.getElementById('inlineTaskEditForm');
  if (old) old.remove();
  editingTaskId = null;
}

function _injectTaskEditForm(id) {
  const t = state.tasks.find(x => x.id === id);
  if (!t) return;
  const anchor = document.getElementById('task-' + id);
  if (!anchor) return;
  const form = document.createElement('div');
  form.className = 'add-form open';
  form.id = 'inlineTaskEditForm';
  form.innerHTML = `
    <div style="font-size:11px;color:var(--muted);font-family:var(--mono);letter-spacing:0.05em;margin-bottom:2px">EDIT TASK</div>
    <input class="form-input" id="etName" value="${t.name.replace(/"/g,'&quot;')}" placeholder="Task name..." style="width:100%">
    <div class="form-row">
      <select class="form-select" id="etCat" onchange="onTaskCategorySelectChange(this)" data-prev="${taskEsc(t.category)}">${taskCategoryOptionsHTML(t.category)}</select>
      <select class="form-select" id="etPrio">
        <option value="high" ${t.priority==='high'?'selected':''}>&#128308; High</option>
        <option value="med" ${t.priority==='med'?'selected':''}>&#128993; Medium</option>
        <option value="low" ${t.priority==='low'?'selected':''}>&#128994; Low</option>
      </select>
    </div>
    <div style="display:flex;flex-direction:column;gap:3px">
      <label style="font-size:10px;color:var(--muted);font-family:var(--mono)">DEADLINE DATE</label>
      <input class="form-input" id="etDue" type="text" readonly data-optional="1" data-iso="${t.due||''}" value="${t.due?fmtDate(t.due):''}" style="width:100%">
    </div>
    <input class="form-input" id="etNote" placeholder="Notes..." value="${(t.note||'').replace(/"/g,'&quot;')}" style="width:100%">
    <div class="form-actions">
      <button class="btn-cancel" onclick="_removeTaskEditForm()">Cancel</button>
      <button class="btn-save" onclick="submitEditTask()">SAVE CHANGES</button>
    </div>
  `;
  anchor.insertAdjacentElement('afterend', form);
  form.scrollIntoView({ behavior:'smooth', block:'nearest' });
  initDatePicker('etDue');
  document.getElementById('etName').focus();
}

async function submitEditTask() {
  if (!editingTaskId) return;
  const updates = {
    name:     document.getElementById('etName').value.trim(),
    category: document.getElementById('etCat').value,
    priority: document.getElementById('etPrio').value,
    due:      document.getElementById('etDue').dataset.iso || null,
    note:     document.getElementById('etNote').value.trim()
  };
  if (!updates.name) { notify('\u26A0 Error','Task name required','var(--accent2)'); return; }
  if (updates.category === '__new') { notify('\u26A0 Error','Pick a category','var(--accent2)'); return; }
  setSyncStatus('syncing');
  await db.from('tasks').update(updates).eq('id', editingTaskId).eq('user_id', currentUser.id);
  const t = state.tasks.find(x => x.id === editingTaskId);
  if (t) Object.assign(t, updates);
  setSyncStatus('synced');
  _removeTaskEditForm();
  notify('\u270F Task Updated', updates.name, 'var(--accent)');
  renderTasks();
}

function toggleAddForm() {
  _removeTaskEditForm();
  const f = document.getElementById('addForm');
  f.classList.toggle('open');
  if (f.classList.contains('open')) {
    ['taskNameInput','taskNoteInput'].forEach(id => document.getElementById(id).value = '');
    dpClear('taskDueInput');
    fillTaskCategorySelect('taskCatInput', 'module');
    document.getElementById('taskPrioInput').value = 'med';
    document.getElementById('taskNameInput').focus();
  }
}
function cancelTaskForm() { document.getElementById('addForm').classList.remove('open'); }

async function saveTask() {
  const name = document.getElementById('taskNameInput').value.trim();
  if (!name) { notify('\u26A0 Error','Task name required','var(--accent2)'); return; }
  if (document.getElementById('taskCatInput').value === '__new') { notify('\u26A0 Error','Pick a category','var(--accent2)'); return; }
  const task = { user_id:currentUser.id, name, category:document.getElementById('taskCatInput').value, due:document.getElementById('taskDueInput').dataset.iso||null, priority:document.getElementById('taskPrioInput').value, note:document.getElementById('taskNoteInput').value.trim(), done:false, created_on:today() };
  setSyncStatus('syncing');
  const {data,error} = await db.from('tasks').insert(task).select().single();
  if (error) { notify('\u26A0 Error','Could not save task','var(--danger)'); setSyncStatus('error'); return; }
  state.tasks.unshift({...data, createdOn:data.created_on});
  setSyncStatus('synced');
  document.getElementById('addForm').classList.remove('open');
  ['taskNameInput','taskNoteInput'].forEach(id => document.getElementById(id).value = '');
  dpClear('taskDueInput');
  notify('\u2736 Task Added', name);
  renderTasks();
}

async function toggleTask(id, currentDone) {
  setSyncStatus('syncing');
  // completed_at is stamped on tick and cleared on reopen, so "done this
  // week" can be counted. Rows ticked before it existed stay null.
  const completed_at = currentDone ? null : new Date().toISOString();
  const {error} = await db.from('tasks').update({done:!currentDone, completed_at}).eq('id',id).eq('user_id', currentUser.id);
  if (error) { setSyncStatus('error'); return; }
  const t = state.tasks.find(x => x.id===id);
  if (t) { t.done = !currentDone; t.completedAt = completed_at; if (!currentDone) notify('\u2713 Completed!', t.name, 'var(--success)'); }
  await syncTodaysTaskBlocks(id, !currentDone);
  setSyncStatus('synced');
  if (editingTaskId === id) _removeTaskEditForm();
  renderTasks();
}

// Ticking a task in the Tasks tab also ticks (or unticks) its block in
// today's Daily plan, so the two never disagree about today.
async function syncTodaysTaskBlocks(taskId, done) {
  const blocks = (state.dailyTasks || []).filter(d => d.source_type === 'task' && d.source_id === taskId && d.date === today() && d.done !== done);
  for (const d of blocks) {
    const { error } = await db.from('daily_tasks').update({ done }).eq('id', d.id).eq('user_id', currentUser.id);
    if (!error) d.done = done;
  }
  if (blocks.length && typeof renderDaily === 'function') renderDaily();
}

// Failing is manual, not automatic on deadline: sometimes the right move is to
// extend the deadline instead. A failed task is also done=true so every
// "!done = pending" filter elsewhere (calendar, daily planner, schedule) skips it.
async function setTaskFailed(id, failed) {
  setSyncStatus('syncing');
  // Failing stamps failed_at; restoring reopens the task, so both stamps clear.
  const failed_at = failed ? new Date().toISOString() : null;
  const {error} = await db.from('tasks').update({done:failed, failed, failed_at, completed_at:null}).eq('id',id).eq('user_id', currentUser.id);
  if (error) { setSyncStatus('error'); return; }
  const t = state.tasks.find(x => x.id===id);
  if (t) { t.done = failed; t.failed = failed; t.failedAt = failed_at; t.completedAt = null; }
  setSyncStatus('synced');
  if (editingTaskId === id) _removeTaskEditForm();
  if (t) notify(failed ? '✕ Marked Failed' : '↺ Restored', t.name, failed ? 'var(--accent2)' : 'var(--accent)');
  renderTasks();
}
function failTask(id)    { return setTaskFailed(id, true); }
function restoreTask(id) { return setTaskFailed(id, false); }

async function deleteTask(id) {
  setSyncStatus('syncing');
  await db.from('tasks').delete().eq('id',id).eq('user_id', currentUser.id);
  state.tasks = state.tasks.filter(x => x.id!==id);
  setSyncStatus('synced');
  if (editingTaskId === id) _removeTaskEditForm();
  renderTasks();
}
