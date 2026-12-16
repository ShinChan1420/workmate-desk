// Triage: urgency scores, email-to-task links and AI reads of email.
// Split out of data.js by feature; functions still change `state` and then call render() (see core.js).
import Urgency from '../models/urgency';
import Categories from '../models/categories';
import { state, api, render, toast, errorText, pool, DAY, allTasks, taskById, update, setKey, dropKey, tasksOn, store, isJira } from '../models/core';
import { eventStart } from './calendar';
import { aiKey, heads, isNoise, loadBody } from './mail';
import { listeners, mailChanged, analyzeRequested } from '../models/store';
import { matchesQuery } from './everhour';
import { codeOn, codeNeedsYou, codeForTask, codeForMail, codeLinks } from './code';
import { categorySetup, aiSkipped, aiReadingOf, aiReadOf, inInbox } from './categories';

// ---------- urgency, linking, AI ----------
export const linkedTasks = (email) => (state.links[email.key] || []).map(taskById).filter(Boolean);

function relatedTasks(email) {
  const tasksByGid = new Map();
  linkedTasks(email).forEach((task) => tasksByGid.set(task.gid, task));
  (aiReadOf(email)?.suggestions || []).filter((suggestion) => suggestion.confidence === 'high').forEach((suggestion) => { const task = taskById(suggestion.task_gid); if (task) tasksByGid.set(task.gid, task); });
  if (Urgency.isAsanaNotification(email.from)) Urgency.matchTasks(email, state.tasks).forEach((task) => tasksByGid.set(task.gid, task));
  return [...tasksByGid.values()];
}

// emails per task gid (linked or related), rebuilt by rescore: matching every task against every email per redraw is too slow
let mailsByTask = new Map();
export const threadsForTask = (gid) => mailsByTask.get(gid) || [];

// call after emails, links, AI reads, urgency rules or tasks change
export function rescore() {
  const now = new Date();
  const soon = new Set();
  for (const calendarEvent of state.events) {
    const startsAt = eventStart(calendarEvent);
    if (startsAt > now && startsAt - now < DAY) (calendarEvent.attendees || []).forEach((attendee) => !attendee.self && soon.add(attendee.email.toLowerCase()));
  }
  const byTask = new Map();
  for (const email of state.emails) {
    const related = relatedTasks(email);
    const auto = Urgency.scoreEmail(email, { linkedTasks: related, meetingSoonWith: soon, ai: aiReadOf(email), now });
    const rule = Categories.urgencyRule(email, categorySetup(), { linked: (state.links[email.key] || []).length > 0 });
    email.urgency = Urgency.applyOverride(auto, state.urgencyOverrides.threads[email.key], state.urgencyOverrides.senders[email.fromAddress], rule);
    for (const gid of new Set([...(state.links[email.key] || []), ...related.map((task) => task.gid)])) byTask.set(gid, [...(byTask.get(gid) || []), email]);
  }
  mailsByTask = byTask;
}

const signalGids = () => new Set([...Object.values(state.links).flat(), ...mailsByTask.keys()]);

// tasks worth attention now (Focus pane, Priority tab, widget), most pressing first
export function rankedTasks(maxRank = 9) {
  const linked = signalGids(), now = new Date(), farFuture = 8.64e15;
  return allTasks().map((task) => ({ task, signal: Urgency.taskSignal(task, linked, now, state.urgencyOverrides.tasks?.[task.gid]), due: +(Urgency.dueDate(task) || farFuture) }))
    .filter((ranked) => maxRank >= 9 || (ranked.signal.signal && ranked.signal.rank <= maxRank))
    .sort((firstRanked, secondRanked) => firstRanked.signal.rank - secondRanked.signal.rank || blockWeight(firstRanked.task) - blockWeight(secondRanked.task) || firstRanked.due - secondRanked.due);
}
// conversations that need you: above normal urgency, not muted, and not in a category you keep away from the AI (Ad)
export const attentionMail = () => heads(state.emails).filter((email) => email.urgency && email.urgency.level !== 'normal' && !isNoise(email) && !aiSkipped(email) && inInbox(email)).sort((firstEmail, secondEmail) => secondEmail.urgency.score - firstEmail.urgency.score);

// One priority list: tasks and email conversations together. Now: overdue tasks, tasks due by tomorrow and urgent
// conversations; Soon: tasks due this week and high-priority conversations. -> [{ kind, tier, ... }]
export function priorityItems() {
  const tasks = tasksOn() ? rankedTasks(3).map((ranked) => ({ kind: 'task', key: `task:${ranked.task.gid}`, tier: ranked.signal.rank <= 2 ? 0 : 1, order: ranked.signal.rank, ranked })) : [];
  const code = codeItems(tasks), nudges = nudgedTasks(tasks);
  const mails = foldNotifications([...tasks, ...nudges, ...code], attentionMail().filter((email) => ['urgent', 'high'].includes(email.urgency.level))
    .map((email) => ({ kind: 'mail', key: `mail:${email.key}`, tier: email.urgency.level === 'urgent' ? 0 : 1, order: -email.urgency.score, email })));
  return [...tasks, ...nudges, ...code, ...mails].sort((first, second) => first.tier - second.tier || KIND_ORDER[first.kind] - KIND_ORDER[second.kind] || first.order - second.order);
}
const KIND_ORDER = { task: 0, code: 1, mail: 2 };

// code work linked to a listed task rides on that task's row; the rest gets rows of its own
function codeItems(tasks) {
  if (!codeOn()) return [];
  const { pinned, delayed } = focusPrefs(), keep = (key) => pinned.includes(key) || delayed[key]; // your choice on its own row stands
  const needs = codeNeedsYou(), byItem = new Map(needs.filter((need) => !keep(codeKey(need))).map((need) => [need.item, need])), attached = new Set();
  tasks.filter((entry) => !delayed[entry.key]).forEach((entry) => {
    entry.code = codeForTask(entry.ranked.task.gid).filter((item) => byItem.has(item)).map((item) => byItem.get(item));
    entry.code.forEach((need) => { attached.add(need); entry.tier = Math.min(entry.tier, need.tier); });
  });
  return needs.filter((need) => !attached.has(need)).map((need) => ({ kind: 'code', key: codeKey(need), tier: need.tier, order: -(Date.parse(need.item.updated) || 0), ...need }));
}
const codeKey = (need) => `code:${need.item.id}`;
const keysOf = (item) => [item.key, ...(item.code || []).map(codeKey), ...(item.foldedKeys || [])];
// tasks worth a look even when nothing is due (Urgency.nudge); a listed task with a merged pull request says so on its row
// ponytail: the 3 quietest stalled tasks, so a long Jira backlog can't flood the list
const MERGED = 'Its pull request merged: done?', STALLED_MAX = 3;
function nudgedTasks(listed) {
  if (!codeOn()) return [];
  const { coded, merged } = codeLinks(), listedGids = new Set(listed.map((entry) => entry.ranked.task.gid)), now = new Date();
  listed.filter((entry) => merged.has(entry.ranked.task.gid)).forEach((entry) => { entry.code = [...(entry.code || []), { item: merged.get(entry.ranked.task.gid)[0], why: MERGED, tier: 1 }]; });
  const nudged = allTasks().filter((task) => !listedGids.has(task.gid) && state.urgencyOverrides.tasks?.[task.gid] !== 'normal').flatMap((task) => {
    const why = Urgency.nudge(task, { merged: merged.has(task.gid), hasCode: coded.has(task.gid), now });
    return why ? [{ kind: 'task', key: `task:${task.gid}`, tier: why === MERGED ? 0 : 1, order: 2, ranked: { task, signal: { signal: true, why, rank: 2 } } }] : [];
  });
  const stalled = nudged.filter((entry) => entry.tier === 1).sort((first, second) => Date.parse(first.ranked.task.modified_at) - Date.parse(second.ranked.task.modified_at));
  return [...nudged.filter((entry) => entry.tier === 0), ...stalled.slice(0, STALLED_MAX)];
}

// a notification email about something already on the list folds into that row
// mail about a delayed row stays a row of its own, so it can't hide in the Delayed fold
const JIRA_SENDER = /^jira@/i;
function foldNotifications(all, mails) {
  const { delayed } = focusPrefs(), listed = all.filter((entry) => !delayed[entry.key]), byKey = new Map(listed.map((entry) => [entry.key, entry]));
  const ownerOf = (email) => {
    for (const item of codeForMail(email)) {
      const owner = byKey.get(`code:${item.id}`) || byKey.get(`task:${item.id}`) || listed.find((entry) => entry.code?.some((need) => need.item === item));
      if (owner) return owner;
    }
    return JIRA_SENDER.test(email.fromAddress || '') ? listed.find((entry) => entry.kind === 'task' && isJira(entry.ranked.task.gid) && new RegExp(`\\b${entry.ranked.task.gid.slice(5)}\\b`).test(email.subject || '')) : null;
  };
  return mails.filter((mail) => {
    const owner = ownerOf(mail.email);
    if (owner) Object.assign(owner, { folded: (owner.folded || 0) + 1, foldedKeys: [...(owner.foldedKeys || []), mail.key], tier: Math.min(owner.tier, mail.tier) });
    return !owner;
  });
}
export const foldedText = (count) => (count ? `${count} notification email${count > 1 ? 's' : ''} folded in` : '');

const codeText = (item) => `${item.item.title} ${item.item.repo}`.toLowerCase();

// ---------- today's focus: the top of the priority list, items you lifted first; delayed items wait for their day ----------
export const FOCUS_SIZE = 5; // ponytail: fixed size, make it a setting if 5 doesn't suit
const today = () => new Date().toDateString();
// a lift lasts for today only, so focus can't silently grow day after day
function focusPrefs() {
  const prefs = store.get('priorityFocus') || {}, now = new Date();
  return { pinned: prefs.pinnedOn === today() ? prefs.pinned || [] : [], delayed: Object.fromEntries(Object.entries(prefs.delayed || {}).filter(([, until]) => new Date(until) > now)) };
}
function changeFocus(key, { pin = false, until = null }) {
  const { pinned, delayed } = focusPrefs();
  delete delayed[key];
  store.set('priorityFocus', { pinnedOn: today(), pinned: [...(pin ? [key] : []), ...pinned.filter((pinnedKey) => pinnedKey !== key)], delayed: until ? { ...delayed, [key]: until } : delayed });
  render();
}
export const liftFocus = (key) => changeFocus(key, { pin: true });
export const releaseFocus = (key) => changeFocus(key, {}); // unpin, or bring a delayed item back
export const delayFocus = (key, until) => changeFocus(key, { until });
export const isPinned = (key) => focusPrefs().pinned.includes(key);
export const delayedUntil = (key) => focusPrefs().delayed[key] || null;

export const todaysPlan = () => { const plan = store.get('priorityPlan'); return plan?.day === today() ? plan : null; };
const openNames = (list) => (list || []).filter((dependency) => !dependency.completed).map((dependency) => dependency.name);
// a tie-break within the same reason: blocked tasks sink, tasks others wait on rise
const blockWeight = (task) => (openNames(task.dependencies).length ? 1 : openNames(task.dependents).length ? -1 : 0);
const taskItem = (ranked) => ({ kind: 'task', key: `task:${ranked.task.gid}`, tier: 2, order: ranked.signal.rank, ranked });
// a task outside the priority list, so you can lift it from search
const outsideItem = (key) => { const ranked = key.startsWith('task:') && rankedTasks(9).find((candidate) => `task:${candidate.task.gid}` === key); return ranked ? taskItem(ranked) : null; };

export function searchPriority(query) {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  const items = priorityItems(), keys = new Set(items.map((item) => item.key));
  const others = rankedTasks(9).filter((ranked) => !keys.has(`task:${ranked.task.gid}`)).map(taskItem);
  return [...items, ...others].filter((item) => (item.kind === 'task' ? matchesQuery(item.ranked.task, text) : item.kind === 'code' ? codeText(item).includes(text) : `${item.email.subject} ${item.email.fromName}`.toLowerCase().includes(text))).slice(0, 30);
}

function focusCandidate(item) {
  if (item.kind === 'mail') {
    const read = aiReadOf(item.email);
    return { key: item.key, kind: 'mail', title: item.email.subject, from: item.email.fromName, urgency: item.email.urgency.level, reasons: item.email.urgency.reasons, summary: read?.summary || item.email.snippet, next: read?.action_needed || '' };
  }
  if (item.kind === 'code') return { key: item.key, kind: 'code', title: item.item.title, repo: item.item.repo, signal: item.why };
  const { task, signal } = item.ranked;
  return { key: item.key, kind: 'task', title: task.name, ...(item.code?.length ? { code: item.code.map((need) => need.why) } : {}), due: task.due_at || task.due_on || '', signal: signal.why, priority: state.urgencyOverrides.tasks?.[task.gid] || task.priority || '',
    project: task.projects?.[0]?.name || '', blockedBy: openNames(task.dependencies), blocking: openNames(task.dependents) };
}

export async function planFocus() {
  const { delayed } = focusPrefs();
  const active = priorityItems().filter((item) => !delayed[item.key]);
  if (!active.length) { toast('Nothing to plan: no open items that need you'); return; }
  const plan = await api.planFocus({ today: today(), items: active.map(focusCandidate) });
  store.set('priorityPlan', { ...plan, day: today(), at: Date.now(), seen: active.slice(0, 40).flatMap(keysOf) });
  render();
}

// tasks sort ahead of mail in a tier, so a long overdue backlog would push every conversation out of sight
const seatMail = (list, size, seats, isMail) => {
  const reserved = list.filter(isMail).slice(0, Math.max(0, Math.min(seats, size)));
  return [...reserved, ...list.filter((item) => !reserved.includes(item))].slice(0, Math.max(0, size));
};

// Today's focus: what you lifted, then the AI's pick for today (or, without one, the top by tier and dependencies).
// Upcoming: anything pressing that arrived after the plan, then the AI's other picks (or the next 10). Everything else and
// delayed items fold away.
export function focusPlan() {
  const { pinned, delayed } = focusPrefs(), plan = todaysPlan(), items = priorityItems();
  const byKey = new Map(items.map((item) => [item.key, item]));
  const pick = (keys) => keys.map((key) => byKey.get(key)).filter((item) => item && !delayed[item.key]);
  const active = items.filter((item) => !delayed[item.key]);
  const lifted = pinned.map((key) => byKey.get(key) || outsideItem(key)).filter((item) => item && !delayed[item.key]);
  const aiFocus = plan ? pick(plan.focus.map((entry) => entry.key)) : [];
  const focus = plan ? [...new Set([...lifted, ...aiFocus])].slice(0, Math.max(FOCUS_SIZE, lifted.length))
    : [...lifted, ...seatMail(active.filter((item) => !lifted.includes(item)), FOCUS_SIZE - lifted.length, 1, (item) => item.kind === 'mail' && item.tier === 0)];
  const afterFocus = (list) => [...new Set(list)].filter((item) => !focus.includes(item));
  const seen = new Set(plan?.seen || []), arrived = plan ? active.filter((item) => item.tier === 0 && keysOf(item).some((key) => !seen.has(key))) : [];
  const upcoming = plan ? afterFocus([...arrived, ...aiFocus, ...pick(plan.upcoming.map((entry) => entry.key))]) : seatMail(afterFocus(active), 10, 3, (item) => item.kind === 'mail');
  const notes = new Map([...arrived.map((item) => [item.key, 'New since your plan']), ...[...(plan?.upcoming || []), ...(plan?.focus || [])].map((entry) => [entry.key, entry.why])]);
  return { focus, upcoming, rest: afterFocus(active).filter((item) => !upcoming.includes(item)), delayed: items.filter((item) => delayed[item.key]), plan, noteOf: (key) => notes.get(key) || '' };
}

export async function setLinks(threadKey, gids) {
  state.links = await api.setLinks(threadKey, gids);
  rescore(); render();
}

export async function setUrgency(kind, itemKey, level) {
  state.urgencyOverrides = await api.setUrgency(kind, itemKey, level);
  rescore(); render();
}

// What a saved AI read was judged against: the due dates of the tasks it concerns (linked, or suggested with
// high or medium confidence). Urgency depends on them and on today's date, so a read goes stale when either moves.
export function aiFingerprint(email, result) {
  const gids = new Set([...(state.links[email.key] || []), ...(result?.suggestions || []).filter((suggestion) => suggestion.confidence !== 'low').map((suggestion) => suggestion.task_gid)]);
  return [...gids].sort().map((gid) => { const task = taskById(gid); return `${gid}:${task ? task.due_at || task.due_on || '-' : 'gone'}`; }).join(',');
}
// A new day only matters for mail that asks something of you; a newsletter read stays good.
export function aiStale(email, result) {
  if (!result) return false;
  const asksSomething = result.urgency !== 'low' && result.action_needed && result.action_needed !== 'None';
  return (asksSomething && result.readOn !== new Date().toDateString()) || (result.fingerprint ?? '') !== aiFingerprint(email, result);
}

// trigger 'auto' (opening an email, or pre-reading new mail) only runs when email triage is set to automatic;
// 'manual' is the Analyse / Analyse again button. A stale saved read is read again instead of reused.
export async function analyze(email, force = false, trigger = 'manual') {
  const analysisKey = aiKey(email), current = state.ai[analysisKey];
  const stale = aiStale(email, current);
  if (!state.config.ai.connected || state.aiPending.has(analysisKey) || (!force && current && !stale)) return;
  if (trigger === 'auto' && !state.config.ai.autoTriage) return;
  if (trigger !== 'manual' && aiSkipped(email)) return; // no tokens on mail you keep away from the AI (Ad); a read you ask for still happens
  update('aiPending', (pending) => { pending.add(analysisKey); }); dropKey('aiErrors', analysisKey);
  render();
  try {
    const body = await loadBody(email);
    // ponytail: AI sees the 150 most time-relevant tasks, not all of them, to keep each call small
    const farFuture = 8.64e15;
    const aiTasks = allTasks().sort((firstTask, secondTask) => (Urgency.dueDate(firstTask) || farFuture) - (Urgency.dueDate(secondTask) || farFuture)).slice(0, 150);
    let result = await api.analyze({
      email: { from: email.from, date: email.date.toString(), subject: email.subject, body: body.text },
      tasks: aiTasks, today: new Date().toDateString(), cacheKey: analysisKey, force: force || stale, trigger,
      categories: categorySetup().useAi ? categorySetup().categories : [], // the AI says which of yours fits; rules still come first
    });
    const fingerprint = aiFingerprint(email, result);
    if (result.fingerprint !== fingerprint) { result = { ...result, fingerprint }; api.aiSave(analysisKey, result); }
    setKey('ai', analysisKey, result);
  } catch (error) {
    const message = errorText(error);
    if (/^Cancelled$/.test(message)) toast('Stopped reading this email'); else setKey('aiErrors', analysisKey, message);
  }
  update('aiPending', (pending) => { pending.delete(analysisKey); });
  rescore(); render();
}
export const cancelAnalysis = (email) => api.aiCancel(aiKey(email));

// AI pre-reads the newest unread emails so urgency is known before you open them (only when triage is automatic).
export function backgroundAnalyze() {
  if (!state.config.ai.connected || !state.config.ai.autoTriage) return;
  // what your AI reading rules ask for; otherwise not bulk mail (promotions, social, forums)
  const wanted = (email) => { const reading = aiReadingOf(email); return reading.read && (!!reading.rule || !email.labelIds.some((label) => /CATEGORY_(PROMOTIONS|SOCIAL|FORUMS)/.test(label))); };
  const todo = heads(state.emails).filter((email) => email.labelIds.includes('UNREAD') && !state.ai[aiKey(email)] && !isNoise(email) && wanted(email)).slice(0, 8);
  pool(todo, state.config.ai.cli ? 1 : 2, (email) => analyze(email, false, 'auto')); // one local AI process at a time keeps the PC light
}


export async function setMuted(list) { state.muted = await api.setFilters(list); render(); }

// mail.js says when mail changed or should be read; triage answers (store.js: the listener middleware)
listeners.startListening({ actionCreator: mailChanged, effect: () => rescore() });
listeners.startListening({ actionCreator: analyzeRequested, effect: ({ payload }) => analyze(payload.email, payload.force, payload.mode) });
