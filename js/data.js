// ── DATA LOADING & SEEDING ──
async function loadAllData() {
  setSyncStatus('syncing');
  try {
    const uid = currentUser.id;
    const { data: habits } = await db.from('habits').select('*').eq('user_id', uid);
    if (habits) {
      semesters = []; // reset so a previous login's dates never carry over
      customTaskCategories = [];
      state.wakeLog = null; // a row from an earlier day must not count as today's
      // nightProtocolItems must load before nightChecks below, since the nightChecks
      // reset builds its keys from the (possibly custom) item list.
      // Wake target and history load first: sleep grading and durations read them.
      state.wakeTarget = []; state.wakeHistory = [];
      habits.filter(row => row.habit_id === 'wakeTarget' || row.habit_id === 'wakeHistory').forEach(loadMinimumDayRow);
      const npRow = habits.find(row => row.habit_id === 'nightProtocolItems');
      if (npRow) loadNightProtocolItemsFromRow(npRow);
      habits.forEach(row => {
        if (state.streaks[row.habit_id]) state.streaks[row.habit_id] = { count: row.count ?? 0, history: row.history ?? [], last_checked: row.last_checked ?? null };
        if (row.habit_id === 'nightChecks') {
          try { state.nightChecks = JSON.parse(row.last_checked || '{}'); } catch(e) {}
          if (row.count !== today()) state.nightChecks = Object.fromEntries(nightProtocolItems.map(c => [c.id, false]));
        }
        if (row.habit_id === 'morningCard') { try { state.morningCard = JSON.parse(row.last_checked); } catch(e) {} }
        if (row.habit_id === 'scheduleBlocks') { loadScheduleBlocksFromRow(row); }
        if (row.habit_id === 'financeCustomCategories') { loadFinanceCustomCategoriesFromRow(row); }
        if (row.habit_id === 'sleepHistory') { loadSleepHistoryFromRow(row); }
        if (row.habit_id === 'semesters') { loadSemestersFromRow(row); }
        if (row.habit_id === 'taskCategories') { loadTaskCategoriesFromRow(row); }
        loadMinimumDayRow(row);
        if (row.habit_id === 'sleepLog') {
          try {
            const sl = JSON.parse(row.last_checked);
            if (sl && (sl.date === today() || sl.date === localYesterday())) {
              sl.graceLevel = sleepGraceLevel(sl.time, sl.date);
              state.sleepLog = sl;
            }
          } catch(e) {}
        }
      });
    }
    const { data: tasks } = await db.from('tasks').select('*').eq('user_id', uid).order('created_at', { ascending: false });
    state.tasks = (tasks || []).map(t => ({ id:t.id, name:t.name, category:t.category||'personal', due:t.due||'', priority:t.priority||'med', note:t.note||'', done:t.done||false, failed:t.failed||false, completedAt:t.completed_at||null, failedAt:t.failed_at||null, createdOn:t.created_on||today() }));
    if (state.tasks.length === 0) await seedDefaultTasks();
    const { data: reviews } = await db.from('reviews').select('*').eq('user_id', uid).order('date', { ascending: false });
    state.reviews = reviews || [];
    const { data: events } = await db.from('events').select('*').eq('user_id', uid).order('date', { ascending: true });
    state.events = events || [];
    const { data: financeTransactions } = await db.from('finance_transactions').select('*').eq('user_id', uid).order('txn_date', { ascending: false }).order('txn_time', { ascending: false });
    state.financeTransactions = financeTransactions || [];
    const { data: financeUnmatched } = await db.from('finance_unmatched').select('*').eq('user_id', uid).order('received_at', { ascending: false });
    state.financeUnmatched = financeUnmatched || [];
    const { data: financeRecurring } = await db.from('finance_recurring').select('*').eq('user_id', uid).order('day_of_month', { ascending: true });
    state.financeRecurring = financeRecurring || [];
    const { data: financeSyncState } = await db.from('finance_sync_state').select('last_synced_at, last_run_at').eq('user_id', uid).maybeSingle();
    state.financeSyncState = financeSyncState || null;
    setSyncStatus('synced');
  } catch(e) { setSyncStatus('error'); console.error(e); }
  state.prevPhase = state.phase;
  computePhase();
  renderAll();
  scheduleNightNotification(); // needs the wake target, so after load
}
async function seedDefaultTasks() {
  const rows = DEFAULT_TASKS.map(t => ({ user_id: currentUser.id, name: t.name, category: t.category, due: t.due || null, priority: t.priority, note: t.note, done: false, created_on: today() }));
  const { data } = await db.from('tasks').insert(rows).select();
  if (data) state.tasks = data.map(t => ({ ...t, createdOn: t.created_on }));
}
function subscribeRealtime() {
  db.channel('taishan-sync')
    .on('postgres_changes', { event:'*', schema:'public', table:'habits',  filter:`user_id=eq.${currentUser.id}` }, () => loadAllData())
    .on('postgres_changes', { event:'*', schema:'public', table:'tasks',   filter:`user_id=eq.${currentUser.id}` }, () => loadAllData())
    .on('postgres_changes', { event:'*', schema:'public', table:'reviews', filter:`user_id=eq.${currentUser.id}` }, () => loadAllData())
    .on('postgres_changes', { event:'*', schema:'public', table:'events',  filter:`user_id=eq.${currentUser.id}` }, () => loadAllData())
    .on('postgres_changes', { event:'*', schema:'public', table:'finance_transactions', filter:`user_id=eq.${currentUser.id}` }, () => loadAllData())
    .on('postgres_changes', { event:'*', schema:'public', table:'finance_unmatched', filter:`user_id=eq.${currentUser.id}` }, () => loadAllData())
    .on('postgres_changes', { event:'*', schema:'public', table:'finance_recurring', filter:`user_id=eq.${currentUser.id}` }, () => loadAllData())
    .on('postgres_changes', { event:'*', schema:'public', table:'finance_sync_state', filter:`user_id=eq.${currentUser.id}` }, () => loadAllData())
    .subscribe();
}
