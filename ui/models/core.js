import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { produce } from 'immer';
import { store as reduxStore, readField, writeFields, redraw, fieldNames, refreshRequested } from './store';
import Urgency from './urgency';
import Sources from './sources';
// window.api comes from preload.js; in a plain browser (npm run dev:ui) a fake one with sample data stands in, never in a build
export const api = window.api || (process.env.NODE_ENV !== 'production' ? require('../api/devApi').default : undefined);

export const DAY = 86400000;
// an email's AI read is kept per account + thread + newest message: a new reply means a fresh read
export const aiKey = (email) => `${email.key}:${email.id}`;

// The window's state is a Redux store (store.js). `state` reads and writes it field by field, so the views and
// controllers keep saying state.view or state.view = 'mail': every write is a `<slice>/set` action (many in one tick
// notify once), and writing the same value again does nothing. To change part of a field, use update(), which hands
// a draft to change and dispatches the result:
//   update('code', (code) => { code.unread.delete(id); });
// render() is a `redraw` action, for code that still changes objects in place; new code shouldn't need it.
export const state = new Proxy({}, {
  get: (_target, field) => (typeof field === 'string' ? readField(field) : undefined),
  set: (_target, field, value) => { if (readField(field) !== value) writeFields({ [field]: value }); return true; },
  deleteProperty: (_target, field) => { writeFields({ [field]: undefined }); return true; },
  has: (_target, field) => fieldNames().includes(field),
  ownKeys: () => fieldNames(),
  getOwnPropertyDescriptor: (_target, field) => ({ enumerable: true, configurable: true, writable: true, value: readField(field) }),
});
export function update(field, recipe) { state[field] = produce(state[field], recipe); }
// one entry of an object field; the value is worked out before the store is read, so an awaited value can't undo
// changes made while it was awaited
export const setKey = (field, entry, value) => update(field, (draft) => { draft[entry] = value; });
export const dropKey = (field, entry) => update(field, (draft) => { delete draft[entry]; });
export function render() { redraw(); }
export { reduxStore };

// Overlapping requests: only the newest one for a slot may write its answer. Call it when a request starts and
// check the returned function when it ends: false means a newer request for the same slot began meanwhile.
const newestRequest = new Map();
export function latest(slot) {
  const token = Symbol(slot);
  newestRequest.set(slot, token);
  return () => newestRequest.get(slot) === token;
}
// the app root redraws whenever the store changes (react-redux; App.js puts the store in a Provider)
export const useRender = () => useSelector((root) => root, { devModeChecks: { identityFunctionCheck: 'never' } }); // on purpose: the root redraws on any change
export const onRender = (listener) => reduxStore.subscribe(listener); // for tests and non-React listeners

// remembered choices live in the app's encrypted database; this is the copy loaded at start-up (loadStore), written through on every change
let saved = {};
const parsed = new Map();
export const store = {
  get: (storageKey) => {
    if (!parsed.has(storageKey)) { let value = null; try { value = JSON.parse(saved[storageKey] ?? 'null'); } catch {} parsed.set(storageKey, value); }
    return parsed.get(storageKey);
  },
  set: (storageKey, value) => {
    const text = JSON.stringify(value);
    parsed.delete(storageKey);
    if (saved[storageKey] === text) return;
    saved[storageKey] = text; api.setUiState({ [storageKey]: text });
  },
};
// before SQLite these were in the window's local storage: move them in once, then clear it
export async function loadStore() {
  saved = await api.uiState();
  parsed.clear();
  if (Object.keys(saved).length || !localStorage.length) return;
  saved = { ...localStorage };
  await api.setUiState(saved);
  localStorage.clear();
}

let toastTimer;
export function toast(message) {
  state.toast = message; state.toastOn = true; render();
  // long messages stay longer: 5 s, plus time to read, up to 15 s
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { state.toastOn = false; render(); }, Math.min(15000, 5000 + String(message).length * 30));
}

// a Windows notification; clicking it brings the window forward and runs onClick
export function notify(title, body, onClick) {
  if (store.get('notify') === false) return;
  const notification = new Notification(title, { body });
  notification.onclick = () => { api.showWindow(); onClick(); };
}

// reload every source: an action, which boot.js listens for, so a feature can ask without importing boot.js
export const refreshAll = () => reduxStore.dispatch(refreshRequested());

export const errorText = (error) => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// a button that shows `busy` while its async onClick runs; errors become a toast
export function BusyButton({ busy, onClick, children, disabled, ...buttonProps }) {
  const [isRunning, setIsRunning] = useState(false);
  const click = async (clickEvent) => {
    if (!busy) return onClick?.(clickEvent);
    setIsRunning(true);
    try { await onClick(clickEvent); } catch (error) { toast(errorText(error)); }
    setIsRunning(false);
  };
  return <button {...buttonProps} disabled={isRunning || disabled} onClick={click}>{isRunning ? busy : children}</button>;
}

// A setup step that waits on something outside the app: the browser, a service, a command-line tool. It counts down
// 30 seconds, with Cancel; then asks `question`, with Try again and Cancel. An answer that comes late still counts.
// cancel() also stops the wait in the main process, where there is one to stop (a browser sign-in).
const WAIT_SECONDS = 30;
export const isCancelledSignIn = (error) => errorText(error) === 'Sign-in cancelled';
// What went wrong shows under the button, inside its card, until the next try (a toast would cover the form).
export function WaitButton({ busy, question = 'Still no answer. Check your connection and the details above.', cancel, onClick, children, disabled, ...buttonProps }) {
  const [secondsLeft, setSecondsLeft] = useState(null); // null: not waiting; 0: asking
  const [failure, setFailure] = useState('');
  const attempt = useRef(0); // a cancelled or replaced attempt failing late shows nothing
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    if (!secondsLeft) return undefined;
    const timer = setTimeout(() => setSecondsLeft((left) => (left ? left - 1 : left)), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft]);
  const start = async () => {
    const mine = ++attempt.current;
    setFailure(''); setSecondsLeft(WAIT_SECONDS);
    try { await onClick(); } catch (error) {
      if (mine === attempt.current && !isCancelledSignIn(error)) { if (mounted.current) setFailure(errorText(error)); else toast(errorText(error)); }
    }
    if (mine === attempt.current && mounted.current) setSecondsLeft(null);
  };
  const stop = async () => { attempt.current++; setSecondsLeft(null); await cancel?.(); };
  const again = async () => { await stop(); start(); };
  if (secondsLeft === null) {
    const button = <button {...buttonProps} disabled={disabled} onClick={start}>{children}</button>;
    return failure ? <span className="signin-wait has-error">{button}<span className="signin-error" role="alert">{failure}</span></span> : button;
  }
  const tiny = /\btiny\b/.test(buttonProps.className || '') ? ' tiny' : '';
  return <span className="signin-wait">{secondsLeft
    ? <><button {...buttonProps} disabled>{busy} {secondsLeft}s</button><button className={`btn ghost${tiny}`} onClick={stop}>Cancel</button></>
    : <><span className="muted">{question}</span>
      <button className={`btn primary${tiny}`} onClick={again}>Try again</button><button className={`btn ghost${tiny}`} onClick={stop}>Cancel</button></>}</span>;
}

// a sign-in that finishes in the browser
export const SignInButton = (props) => <WaitButton busy="Waiting for browser…" question="Did you finish signing in in the browser?" cancel={() => api.signInCancel()} {...props} />;

// A command or value you'll paste somewhere else (a terminal, a form): one click copies it, and it says so.
// block: shown as its own box (a long command, a key) instead of inline.
export function Copy({ text, children, block = false }) {
  const [copied, setCopied] = useState(false);
  const value = text ?? children;
  const copy = async () => {
    try { await api.copyText(String(value)); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch (error) { toast(errorText(error)); }
  };
  const Tag = block ? 'pre' : 'code';
  return <Tag className={classNames('copyable', block && 'ctx-pre', copied && 'copied')} role="button" tabIndex={0} title="Click to copy" onClick={copy}
    onKeyDown={(keyEvent) => { if (keyEvent.key === 'Enter' || keyEvent.key === ' ') { keyEvent.preventDefault(); copy(); } }}>
    {children ?? value}<span className="copy-tag" aria-live="polite">{copied ? 'Copied' : 'Copy'}</span></Tag>;
}

// ---------- helpers ----------
export const decodeEntities = (encodedText) => { const textarea = document.createElement('textarea'); textarea.innerHTML = encodedText || ''; return textarea.value; };
export const htmlToText = (html) => new DOMParser().parseFromString(html, 'text/html').body.textContent || '';
export const key = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const sameDay = (firstDate, secondDate) => key(firstDate) === key(secondDate);
export const hue = (text) => [...(text || '')].reduce((accumulatedHue, character) => (accumulatedHue * 31 + character.charCodeAt(0)) % 360, 7);
export const initials = (fullName) => (fullName || '?').replace(/[^\p{L}\s]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase() || '?';
export const formatTime = (date) => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const formatShortDate = (date) => {
  const now = new Date();
  if (sameDay(date, now)) return formatTime(date);
  if (now - date < 6 * DAY) return date.toLocaleDateString([], { weekday: 'short' });
  return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
};
// GitHub issues and Azure work items assigned to you come from the Code tab's load
let issues = [], issuesFrom = null;
const issueTasks = () => { if (issuesFrom !== state.code.items) { issuesFrom = state.code.items; issues = Sources.issueTasks(issuesFrom); } return issues; };
// tasks and issues you completed in the last 2 minutes: an older load, or a search index that lags, must not bring them back
const completedAt = new Map();
export const markCompleted = (gid) => completedAt.set(gid, Date.now());
export const unmarkCompleted = (gid) => completedAt.delete(gid);
export const recentlyCompleted = (gid) => Date.now() - (completedAt.get(gid) || 0) < 2 * 60 * 1000;
export const allTasks = () => [...state.tasks, ...state.jira, ...state.monday, ...issueTasks()]; // all in the shape of an Asana task
// tasks by gid, rebuilt only when one of those lists is replaced (so replace those arrays, don't push into them)
let byId = new Map(), byIdFrom = [];
export const taskById = (gid) => {
  const lists = [state.tasks, state.jira, state.monday, issueTasks()];
  if (lists.some((list, index) => list !== byIdFrom[index])) { byId = new Map(allTasks().map((task) => [task.gid, task])); byIdFrom = lists; }
  return byId.get(gid);
};
export const isJira = (gid) => String(gid || '').startsWith('jira:');
export const isMonday = (gid) => String(gid || '').startsWith('monday:');
export const isIssue = (gid) => /^(github:issue:|azure:\d)/.test(String(gid || ''));
export const takesComments = (gid) => !isMonday(gid) && !isIssue(gid); // only Asana and Jira take pull request comments
export const issuesOn = () => !!(state.config.github?.connected || state.config.azure?.connected);
export const tasksOn = () => state.config.asana.connected || state.config.jira.connected || !!state.config.monday?.connected || issuesOn();
// which kinds of service you've connected: options about one you haven't are left out (no pull request settings
// without a code host, no email settings without a mail account…)
export const connectedKinds = () => ({
  email: (state.config.accounts || []).length > 0,
  tasks: tasksOn(),
  code: ['github', 'bitbucket', 'azure'].some((host) => state.config[host]?.connected),
  calendar: (state.config.accounts || []).some((account) => account.canReadCalendar !== false),
});
export const hasKind = (kind) => !!connectedKinds()[kind];
export const accountOf = (id) => state.config.accounts.find((account) => account.id === id);
export const primaryGoogle = () => state.config.accounts.find((account) => account.provider === 'google'); // the calendar comes from here
export const providerName = (provider) => (provider === 'microsoft' ? 'Outlook' : 'Gmail');
// An address as people know it. Microsoft names a guest of a work directory after the real address with its "@" made
// "_" (name_outlook.com#EXT#@tenant.onmicrosoft.com); that shows as name@outlook.com.
export const shownAddress = (address) => { const guest = /^(.*)_([^_]+)#EXT#@/i.exec(String(address || '')); return guest ? `${guest[1]}@${guest[2]}` : String(address || ''); };
export const dueLabel = (task) => {
  const daysUntilDue = Urgency.daysUntil(task, new Date());
  if (daysUntilDue === null) return 'No due date';
  if (daysUntilDue < 0) return `Overdue ${-daysUntilDue}d`;
  if (daysUntilDue === 0) return 'Due today';
  if (daysUntilDue === 1) return 'Due tomorrow';
  return `Due ${Urgency.dueDate(task).toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
};
export const dueClass = (task) => { const daysUntilDue = Urgency.daysUntil(task, new Date()); return daysUntilDue === null ? '' : daysUntilDue < 0 ? 'overdue' : daysUntilDue <= 1 ? 'soon' : ''; };
export const URGENCY_TONE = { urgent: 'red', high: 'orange', medium: 'blue', normal: 'gray', low: 'gray' };
export const capitalize = (text) => text[0].toUpperCase() + text.slice(1);
export const dueTone = (task) => ({ overdue: 'red', soon: 'orange' }[dueClass(task)] || 'gray');
export const formatFileSize = (sizeInBytes) => (sizeInBytes > 1048576 ? `${(sizeInBytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(sizeInBytes / 1024))} KB`);
export const classNames = (...classes) => classes.filter(Boolean).join(' ');

export async function pool(items, concurrency, processItem) {
  const results = new Array(items.length); let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) { const itemIndex = nextIndex++; try { results[itemIndex] = await processItem(items[itemIndex]); } catch { results[itemIndex] = null; } }
  }));
  return results.filter(Boolean);
}

export const Avatar = ({ name, seed, className: className = '' }) => <span className={classNames('avatar', className)} style={{ '--h': hue(seed ?? name) }}>{initials(name)}</span>;
// external links open in the default browser through main.js, never inside the app
export const openLink = (url) => (clickEvent) => { clickEvent?.preventDefault(); clickEvent?.stopPropagation(); api.open(url); };

export const icons = {
  refresh: <svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg>,
  pin: <svg viewBox="0 0 24 24"><path d="M9 4h6l-1 6 4 4H6l4-4zM12 14v7" /></svg>,
  widget: <svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="16" height="7" rx="2" /></svg>,
  expand: <svg viewBox="0 0 24 24"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>,
  gear: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>,
  externalLink: <svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>,
  spark: <svg viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg>,
  link: <svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>,
  back: <svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg>,
  stop: <svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none" /></svg>,
  play: <svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" /></svg>,
  down: <svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" /></svg>,
  check: <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
  clip: <svg viewBox="0 0 24 24"><path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l8-8" /></svg>,
  chev: <svg className="chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" /></svg>,
  flag: <svg viewBox="0 0 24 24"><path d="M5 21V4m0 0h11l-2 4 2 4H5" /></svg>,
  eye: <svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>,
  forward: <svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" /></svg>,
  // drawn icons for what used to be emoji or symbol characters (they render differently on Windows and macOS)
  lock: <svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>,
  pencil: <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" /></svg>,
  mapPin: <svg viewBox="0 0 24 24"><path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z" /><circle cx="12" cy="10" r="2.2" /></svg>,
  filter: <svg viewBox="0 0 24 24"><path d="M4 5h16l-6 7v6l-4 2v-8z" /></svg>,
  bell: <svg viewBox="0 0 24 24"><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" /></svg>,
  swap: <svg viewBox="0 0 24 24"><path d="M4 8h14l-3-3M20 16H6l3 3" /></svg>,
  route: <svg viewBox="0 0 24 24"><path d="M6 4v8a4 4 0 0 0 4 4h9M15 12l4 4-4 4" /></svg>,
  list: <svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 9h8M8 12h8M8 15h5" /></svg>,
  key: <svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4" /><path d="M11 12l8-8M16 7l2 2M14 9l2 2" /></svg>,
  alert: <svg viewBox="0 0 24 24"><path d="M12 4 2.5 20h19zM12 10v4M12 17v.5" /></svg>,
  history: <svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4M12 8v4l3 2" /></svg>,
  mail: <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></svg>,
  cloud: <svg viewBox="0 0 24 24"><path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z" /></svg>,
  milestone: <svg viewBox="0 0 24 24"><path d="M12 3 20 12l-8 9-8-9z" /></svg>,
  team: <svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.2a3 3 0 0 1 0 5.6M17.5 14.5A5 5 0 0 1 20.5 19" /></svg>
};
