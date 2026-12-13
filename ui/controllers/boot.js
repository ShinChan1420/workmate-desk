// Start-up, loading everything, leaving Settings, new-item notices and appearance.
// Split out of data.js by feature; functions still change `state` and then call render() (see core.js).
import Sources from '../models/sources';
import { codeOn, loadCode, loadIssues } from './code';
import { loadCodeBoards } from './codeBoards';
import { loadMilestones } from './milestones';
import { state, api, render, toast, store, loadStore, errorText, accountOf, primaryGoogle, notify, update, recentlyCompleted, issuesOn } from '../models/core';
import { listeners, refreshRequested } from '../models/store';
import { gotoTask, homeBoard, loadBoard, loadTasks, refreshBoard, showTasks } from './asana';
import { loadEvents } from './calendar';
import { loadCases } from './cases';
import { loadTimer } from './everhour';
import { loadJira } from './jira';
import { loadMonday } from './monday';
import { gotoMail, heads, isNoise, loadEmails } from './mail';
import { backgroundAnalyze, rescore } from './triage';
import { inInbox } from './categories';

// ---------- notices (Windows notifications) ----------
// After each refresh: tasks and Jira issues newly assigned to me, and urgent unread mail not announced before.
// The first run of each only records what exists, so you aren't flooded on day one.
function noticeNew(storeKey, list, label) {
  const previousGids = store.get(storeKey);
  if (previousGids) {
    const seen = new Set(previousGids), fresh = list.filter((task) => !seen.has(task.gid));
    if (fresh.length === 1) notify(`New ${label} for you`, fresh[0].name, () => gotoTask(fresh[0].gid));
    else if (fresh.length > 1) notify(`${fresh.length} new ${label}s for you`, fresh.slice(0, 3).map((task) => task.name).join('\n'), showTasks);
  }
  store.set(storeKey, list.map((task) => task.gid));
}
function checkNotices() {
  if (state.tasksLoaded) noticeNew('seenTasks', state.tasks, 'Asana task');
  if (state.jiraLoaded) noticeNew('seenJira', state.jira, 'Jira issue');
  if (state.mondayLoaded) noticeNew('seenMonday', state.monday, 'monday.com item');
  const first = store.get('seenUrgent') === null;
  const told = new Set(store.get('seenUrgent') || []);
  const urgent = heads(state.emails).filter((email) => email.urgency?.level === 'urgent' && email.labelIds.includes('UNREAD') && !isNoise(email) && inInbox(email) && !told.has(email.key));
  if (!first) for (const email of urgent.slice(0, 3)) notify(`Urgent: ${email.fromName}`, email.subject, () => gotoMail(email.key));
  store.set('seenUrgent', [...told, ...urgent.map((email) => email.key)].slice(-500));
}

// ---------- load everything ----------
// each source draws as it lands, so tasks don't wait for a slow mailbox or code host
const drawWhenDone = (job) => job && Promise.resolve(job).then(() => { rescore(); render(); });

// Tasks opened before your boards were known fell back to My Tasks: once they are, move to the home board unless you went elsewhere
const openHomeBoard = () => {
  if (!state.homeBoardPending || homeBoard() === 'my') return;
  state.homeBoardPending = false;
  if (state.view === 'tasks' && state.boardSource === 'my' && !state.pickedBoard) loadBoard(homeBoard());
};

// one task load at a time, shared by the full refresh and the every-minute task refresh
let taskLoad = null;
const loadTaskLists = () => (taskLoad ||= (async () => {
  const results = await Promise.allSettled([loadTasks().then(openHomeBoard).then(refreshBoard), loadJira(), loadMonday()]);
  const open = (task) => !recentlyCompleted(task.gid);
  Object.assign(state, { tasks: state.tasks.filter(open), jira: (state.jira || []).filter(open), monday: (state.monday || []).filter(open) });
  taskLoad = null;
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
})());

// tasks change more often than a full refresh comes round; GitHub issues and Azure work items come along, without pull requests and builds
async function loadTaskSources() {
  if (state.loading || taskLoad) return;
  await Promise.allSettled([loadTaskLists(), issuesOn() ? loadIssues() : null]);
  rescore(); render(); checkNotices();
}

export async function loadAll() {
  if (state.loading) return;
  state.loading = true; state.lastLoad = Date.now(); render();
  const jobs = [loadEmails(), loadEvents(), loadTaskLists(), loadTimer(), state.config.salesforce.connected && state.cases.loaded ? loadCases() : null,
    issuesOn() ? loadIssues() : null, codeOn() ? loadCode().then(() => { loadCodeBoards(); }) : null].map(drawWhenDone);
  (await Promise.allSettled(jobs)).forEach((result) => result.status === 'rejected' && toast(errorText(result.reason)));
  state.loading = false;
  rescore(); render();
  // after boards, Jira and Code: milestones come from their projects; they change rarely, so at most every 30 minutes
  if (state.milestones && Date.now() - (state.milestones.at || 0) > 30 * 60 * 1000) loadMilestones();
  checkNotices();
  backgroundAnalyze();
}
listeners.startListening({ actionCreator: refreshRequested, effect: () => loadAll() }); // refreshAll() in core.js

// leave Settings for the tab you opened it from (first-run setup lands on Mail)
export function leaveSetup() {
  state.view = state.backTo || 'mail'; state.fromSettings = false;
  render(); loadAll();
}

// ---------- appearance ----------
export function applyTheme() {
  const theme = state.ui.theme || { bg: 'aurora', dim: 35 };
  document.documentElement.dataset.bg = theme.bg === 'picture' && !state.pic ? 'aurora' : theme.bg;
  document.documentElement.style.setProperty('--dim', String((theme.dim ?? 35) / 100));
  document.documentElement.style.setProperty('--glass-alpha', String((theme.glass ?? 82) / 100));
  if (theme.text) document.documentElement.style.setProperty('--text', theme.text); else document.documentElement.style.removeProperty('--text');
  const wallpaper = document.querySelector('.wallpaper');
  if (wallpaper) wallpaper.style.backgroundImage = theme.bg === 'picture' && state.pic ? `url("${state.pic}")` : '';
}
export async function setTheme(patch) { state.ui = await api.setTheme(patch); applyTheme(); render(); }

// ---------- start-up ----------
export async function boot() {
  await loadStore();
  [state.config, state.links, state.codeLinks, state.urgencyOverrides, state.muted, state.pic, state.categories] = await Promise.all([api.config(), api.links(), api.codeLinks(), api.urgency(), api.filters(), api.wallpaper(), api.categories()]);
  state.category = store.get('mailCategory') ?? '';
  state.ui = state.config.ui;
  state.mailDays = store.get('mailDays') ?? 14;
  state.mailMax = store.get('mailMax') ?? 100;
  state.teamView = store.get('teamView') === true;
  state.showRoutine = store.get('showRoutine') ?? true;
  state.showRanges = store.get('showRanges') ?? true;
  state.hiddenEvents = store.get('hiddenEvents') || { ids: [], series: [] };
  state.hiddenTasks = store.get('hiddenTasks') || [];
  state.defaultBoard = store.get('defaultBoard') || null;
  state.accountFilter = store.get('acctFilter') || '';
  update('code', (code) => { code.unread = new Set(store.get('codeUnread') || []); });
  if (!accountOf(state.accountFilter)) state.accountFilter = '';
  // urgent-mail notices recorded before multi-account used bare Gmail thread ids
  const seen = store.get('seenUrgent'), account = primaryGoogle();
  if (account && seen?.some((threadKey) => !threadKey.includes('|'))) store.set('seenUrgent', seen.map((threadKey) => (threadKey.includes('|') ? threadKey : Sources.mailKey(account.id, threadKey))));
  applyTheme();
  document.documentElement.dataset.os = typeof api.platform === 'string' ? api.platform : 'win32';
  api.onUi((ui) => { state.ui = ui; render(); });
  api.onLinks((links) => { state.links = links; rescore(); render(); });
  api.onTimerChanged(() => loadTimer().then(render).catch(() => {}));
  // the Command Palette dock asked to open a task (or just Workmate Desk)
  api.onOpenTask((gid) => { if (gid) gotoTask(gid); });
  api.onCloseRequest(() => { state.closeAsk = true; render(); });
  state.view = state.config.accounts.length ? 'mail' : 'setup';
  render();
  if (state.config.accounts.length) loadAll();
  // refresh only while the window is visible; catch up when it comes back
  const active = () => state.config.accounts.length && state.view !== 'setup' && !document.hidden;
  const refreshDue = () => active() && Date.now() - state.lastLoad > 3 * 60 * 1000;
  setInterval(() => { if (refreshDue()) loadAll(); else if (active()) loadTaskSources(); }, 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (refreshDue()) loadAll();
    // timer changes made elsewhere (Everhour web, the dock, Claude Code): re-read when the window comes back
    if (!document.hidden && state.config?.everhour?.connected) loadTimer().then(render).catch(() => {});
  });
  for (const sizeName of ['w-list', 'w-focus', 'w-task', 'w-cal']) { const savedSize = store.get(`size--${sizeName}`); if (savedSize) document.documentElement.style.setProperty(`--${sizeName}`, savedSize); }
}
