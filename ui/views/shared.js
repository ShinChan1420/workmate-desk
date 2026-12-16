// Pieces several screens use. Kept apart from App.js so screens don't import each other.
import { useRef, useState, useEffect, useLayoutEffect } from 'react';
import { state, api, render, store, shownAddress, SignInButton, BusyButton, classNames, icons, Avatar, URGENCY_TONE, capitalize, formatFileSize, dueLabel, dueClass, setKey } from '../models/core';
import { problemsWith } from '../controllers/accountProblems';
import { loadAll, completeTask, reopenTask, gotoMail, gotoTask, threadsForTask, elapsed, formatClock, addFiles, setUrgency, foldedText } from '../controllers/data';
import { useTicker } from '../models/hooks';

// ticks every second, like Everhour, without redrawing the rest of the app
export function Card({ badge, badgeClassName, title, subtitle, status, children }) {
  return <div className="card glass">
    <div className="card-head"><span className={classNames('badge', badgeClassName)}>{badge}</span><div><h2>{title}</h2><p>{subtitle}</p></div>{status}</div>
    {children}
  </div>;
}
export const Status = ({ on: connected, off: offLabel = 'Optional', label = 'Connected' }) => (connected ? <span className="status ok">{label}</span> : <span className="status">{offLabel}</span>);

export function Clock() {
  useTicker(1000);
  return <span className="timer-txt">{formatClock(elapsed())}</span>;
}

// ticked = completed; clicking it again reopens the task
export const Check = ({ task }) => <button className={classNames('tc-check', task.completed && 'on')} title={task.completed ? 'Reopen' : 'Mark complete'} aria-label={`${task.completed ? 'Reopen' : 'Mark complete'} ${task.name}`}
  disabled={state.completing.has(task.gid)} onClick={(clickEvent) => { clickEvent.stopPropagation(); (task.completed ? reopenTask : completeTask)(task.gid); }}>{icons.check}</button>;

const LEVELS = [['', 'Auto'], ['urgent', 'Urgent'], ['high', 'High'], ['medium', 'Medium'], ['normal', 'Normal']];

// kind: 'threads' (one email), 'senders' or 'tasks'; autoLevel shows what Auto would pick when a manual choice hides it
export function UrgencyPicker({ kind, itemKey, label, autoLevel }) {
  const currentLevel = state.urgencyOverrides[kind]?.[itemKey] || '';
  return <div className="urg"><span className="muted">{label}</span><div className="seg mini">{LEVELS.map(([level, levelLabel]) =>
    <button key={level} className={classNames(currentLevel === level && 'on', level && 'lv-' + level)} onClick={() => setUrgency(kind, itemKey, level)}>{!level && autoLevel ? `Auto (${autoLevel})` : levelLabel}</button>)}</div></div>;
}

// a compact menu in the app's own style: a native <select> opens a white system list
export function PopMenu({ label, title, value = '', options, onPick, className }) {
  const [open, setOpen] = useState(false), [up, setUp] = useState(false);
  const wrapRef = useRef(null), triggerRef = useRef(null), listRef = useRef(null);
  const items = () => [...(listRef.current?.querySelectorAll('[role="menuitemradio"]') || [])];
  const close = (refocus) => { setOpen(false); if (refocus) triggerRef.current?.focus(); };
  useLayoutEffect(() => {
    if (!open) return undefined;
    const floor = listRef.current.closest('.scroll')?.getBoundingClientRect().bottom ?? window.innerHeight;
    if (listRef.current.getBoundingClientRect().bottom > floor - 8) setUp(true);
    (items().find((item) => item.getAttribute('aria-checked') === 'true') || items()[0])?.focus();
    const onPointer = (pointerEvent) => { if (!wrapRef.current?.contains(pointerEvent.target)) setOpen(false); };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);
  const onKey = (keyEvent) => {
    if (!open) return;
    const list = items(), at = list.indexOf(document.activeElement);
    if (keyEvent.key === 'ArrowDown' || keyEvent.key === 'ArrowUp') { keyEvent.preventDefault(); list[(at + (keyEvent.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus(); }
    else if (keyEvent.key === 'Escape') close(true);
    else if (keyEvent.key === 'Tab') setOpen(false);
    else return;
    keyEvent.stopPropagation();
  };
  return <span className={classNames('pop-menu', className)} ref={wrapRef} onKeyDown={onKey}>
    <button ref={triggerRef} type="button" className={classNames('pop-trigger', value && 'set')} aria-haspopup="menu" aria-expanded={open} aria-label={title} title={title}
      onClick={() => { setUp(false); setOpen(!open); }}>{label}{icons.down}</button>
    {open && <div ref={listRef} className={classNames('pop-list glass', up && 'up')} role="menu" aria-label={title}>
      {options.map(([id, text]) => <button key={id} type="button" role="menuitemradio" aria-checked={id === value} className="pop-opt" onClick={() => { close(true); onPick(id); }}>{text}</button>)}</div>}
  </span>;
}

export const LevelSelect = ({ kind, itemKey }) => {
  const level = state.urgencyOverrides[kind]?.[itemKey] || '';
  return <PopMenu className="lv-menu" title="Set priority" value={level} label={LEVELS.find(([id]) => id === level)?.[1] || 'Auto'} options={LEVELS} onPick={(picked) => setUrgency(kind, itemKey, picked)} />;
};

export const LevelChip =({ level }) => (['urgent', 'high', 'medium'].includes(level) ? <span className={classNames('chip', URGENCY_TONE[level])}>{capitalize(level)}</span> : null);

const linkClickHandler = (action) => (clickEvent) => { clickEvent.preventDefault(); clickEvent.stopPropagation(); action(); };

// one task in Focus, Priority and the widget
export const FocusItem = ({ task, signal: urgency, note, code = [], folded = 0 }) => <a href="#" className="focus-item" onClick={linkClickHandler(() => gotoTask(task.gid))}>
  <span className={classNames('tdot', dueClass(task))} /><span><span className="fi-name">{task.name}</span><span className="muted">{urgency.why}{task.projects?.[0] ? ' · ' + task.projects[0].name : ''}</span>
    {!!(code.length || folded) && <span className="fi-code">{[...code.map((need) => need.why), foldedText(folded)].filter(Boolean).join(' · ')}</span>}
    {note && <span className="fi-note">{note}</span>}</span></a>;

export const TaskRow = ({ task, children }) => <div className="task-row">
  <span className={classNames('tdot', dueClass(task))} />
  <span className="tr-main"><a href="#" onClick={linkClickHandler(() => gotoTask(task.gid))}>{task.name}</a>
    <span className="muted">{dueLabel(task)}{task.projects?.[0] ? ' · ' + task.projects[0].name : ''}</span></span>
  {children}</div>;

export const MiniMail = ({ email }) => <a href="#" className="mini-mail" onClick={linkClickHandler(() => gotoMail(email.key))}><b>{email.fromName}</b> {email.subject}</a>;

export function RelatedMail({ gid, mails = threadsForTask(gid) }) {
  return mails.length ? <><div className="sub">Related mail {mails.length}</div>{mails.map((email) => <MiniMail key={email.key} email={email} />)}</> : null;
}

export const CommentRow = ({ name, avatar, meta, action, children }) => <div className="comment">
  {avatar || <Avatar name={name} className="sm" />}
  <div><div><b>{name}</b> <span className="muted">{meta}</span>{action}</div>{children}</div></div>;

// comment box; with `files`, it also takes pasted, dropped or picked files (into state.files)
export function Composer({ id, onPost, files, placeholder }) {
  const [text, setTextNow] = useState(state.drafts[id] || '');
  const setText = (newText) => { setKey('drafts', id, newText); setTextNow(newText); }; // kept while you look at other tabs
  const [drop, setDrop] = useState(false);
  const postButtonRef = useRef(null);
  const post = async () => { await onPost(text); setText(''); };
  const paste = (clipboardEvent) => {
    if (!files || !clipboardEvent.clipboardData?.files?.length) return;
    if (!clipboardEvent.clipboardData.getData('text')) clipboardEvent.preventDefault(); // a pure picture/file paste: don't also paste text
    addFiles(clipboardEvent.clipboardData.files);
  };
  const dragOver = (dragEvent) => { if (files && dragEvent.dataTransfer?.types?.includes('Files')) { dragEvent.preventDefault(); setDrop(true); } };
  const dropped = (dragEvent) => { if (!files || !dragEvent.dataTransfer?.files?.length) return; dragEvent.preventDefault(); setDrop(false); addFiles(dragEvent.dataTransfer.files); };
  return <div className={classNames('composer', drop && 'drop')} onDragOver={dragOver} onDragLeave={(dragEvent) => { if (!dragEvent.currentTarget.contains(dragEvent.relatedTarget)) setDrop(false); }} onDrop={dropped}>
    <textarea aria-label={placeholder || "Comment"} className="field" rows={3} placeholder={placeholder} value={text} onPaste={paste}
      onChange={(changeEvent) => setText(changeEvent.target.value)} onKeyDown={(keyEvent) => { if (keyEvent.key === 'Enter' && keyEvent.ctrlKey) { keyEvent.preventDefault(); postButtonRef.current?.click(); } }} />
    {files && <div className="pending">{state.files.map((file, fileIndex) => <span key={fileIndex} className="pend">{file.preview ? <img src={file.preview} alt="" /> : icons.clip}<span>{file.name}</span><span className="muted">{formatFileSize(file.size)}</span>
      <button className="chip-x" title="Remove" onClick={() => { state.files = state.files.filter((otherFile, otherIndex) => otherIndex !== fileIndex); render(); }}>×</button></span>)}</div>}
    <div className="row end">
      {files && <label className="btn ghost tiny attach-btn" title="Attach files">{icons.clip}Attach<input type="file" multiple hidden onChange={(changeEvent) => { addFiles(changeEvent.target.files); changeEvent.target.value = ''; }} /></label>}
      <BusyButton ref={postButtonRef} className="btn primary tiny" busy={files && state.files.length ? 'Uploading…' : 'Posting…'} onClick={post}>Comment</BusyButton>
    </div>
  </div>;
}

// resizable pane edge: drag to resize, double-click to reset
export function Resizer({ name, direction }) {
  const down = (pointerEvent) => {
    const handle = pointerEvent.currentTarget, pane = handle.parentElement, sign = direction === 'left' ? -1 : 1;
    const startX = pointerEvent.clientX, startWidth = pane.getBoundingClientRect().width, prop = `--${name}`;
    // Pointer events only: cancelling pointerdown suppresses the legacy mouse events, so mixing the two
    // would never see the release and leave the drag stuck on. Any way the drag can end, ends it.
    pointerEvent.preventDefault();
    try { handle.setPointerCapture(pointerEvent.pointerId); } catch {} // keeps the release even if it happens outside the window
    document.body.classList.add('resizing'); // also stops the email iframe from swallowing the drag
    const move = (moveEvent) => document.documentElement.style.setProperty(prop, `${Math.round(Math.max(220, Math.min(900, startWidth + (moveEvent.clientX - startX) * sign)))}px`);
    const endDrag = () => {
      window.removeEventListener('pointermove', move);
      ['pointerup', 'pointercancel', 'blur'].forEach((eventType) => window.removeEventListener(eventType, endDrag));
      handle.removeEventListener('lostpointercapture', endDrag);
      document.body.classList.remove('resizing');
      store.set('size' + prop, document.documentElement.style.getPropertyValue(prop));
    };
    window.addEventListener('pointermove', move);
    ['pointerup', 'pointercancel', 'blur'].forEach((eventType) => window.addEventListener(eventType, endDrag));
    handle.addEventListener('lostpointercapture', endDrag);
  };
  const reset = () => { document.documentElement.style.removeProperty(`--${name}`); store.set(`size--${name}`, null); };
  // the keyboard: focus the handle, then arrow keys resize (Shift for bigger steps), Home resets
  const key = (keyEvent) => {
    const pane = keyEvent.currentTarget.parentElement, prop = `--${name}`, sign = direction === 'left' ? -1 : 1;
    const delta = { ArrowLeft: -1, ArrowRight: 1 }[keyEvent.key];
    if (keyEvent.key === 'Home') { keyEvent.preventDefault(); reset(); return; }
    if (!delta) return;
    keyEvent.preventDefault();
    const width = Math.round(Math.max(220, Math.min(900, pane.getBoundingClientRect().width + delta * sign * (keyEvent.shiftKey ? 64 : 16))));
    document.documentElement.style.setProperty(prop, `${width}px`);
    store.set('size' + prop, `${width}px`);
  };
  return <div className={classNames('resizer', direction)} onPointerDown={down} onDoubleClick={reset} onKeyDown={key} tabIndex={0} role="separator" aria-orientation="vertical"
    aria-label="Resize pane: arrow keys, Home to reset" title="Drag or use the arrow keys to resize; double-click to reset" />;
}

// A hover card: the full content of an item while the pointer is on it (or it has keyboard focus), placed beside it
// and kept inside the window. One card for the whole window; hoverCard(content) gives the props to put on an item.
let showCard = () => {};
// Which cards of one list are unfolded. Lists start folded, so they read as a summary.
export function useFolds() {
  const [openIds, setOpenIds] = useState(() => new Set());
  return {
    isOpen: (id) => openIds.has(id),
    toggle: (id) => setOpenIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; }),
    open: (id) => setOpenIds((current) => new Set(current).add(id)),
    setAll: (ids) => setOpenIds(new Set(ids)),
  };
}

// Foldable section; folded, it keeps a one-line summary. What you fold is remembered.
export function Fold({ name, className, head, hint, children, openByDefault }) {
  return <details className={classNames('ctx glass-inner fold', className)} open={!!(store.get('fold:' + name) ?? openByDefault)} onToggle={(toggleEvent) => store.set('fold:' + name, toggleEvent.currentTarget.open)}>
    <summary className="ctx-head">{icons.chev}{head}{hint && <span className="fold-hint">{hint}</span>}</summary>{children && <div className="fold-body">{children}</div>}</details>;
}
// a button inside a fold header acts without folding it
export const inSummary = (action) => (clickEvent) => { clickEvent.preventDefault(); clickEvent.stopPropagation(); action(); };

// a list's heading, with one button that unfolds or folds every card in it
export function FoldListHead({ title, ids, folds }) {
  const anyOpen = ids.some((id) => folds.isOpen(id));
  return <div className="fcard-list-head"><span className="sub">{title}</span>
    {ids.length > 1 && <button className="link-btn" onClick={() => folds.setAll(anyOpen ? [] : ids)}>{anyOpen ? 'Collapse all' : 'Expand all'}</button>}</div>;
}

// A card that folds to one summary row: an optional control before it (a checkbox, kept outside the fold button so
// using it doesn't unfold the card), an optional number, a title, a line saying what it does, and something on the
// right (a chip). Unfolded: the editor, then an optional footer row of actions.
export function FoldCard({ id, folds, lead, number, title, summary, aside, off, footer, children }) {
  const open = folds.isOpen(id), bodyId = `fcard-${id}`;
  return <div className={classNames('fcard', open && 'open', off && 'off', lead && 'has-lead')}>
    <div className="fcard-top">{lead}
      <button className="fcard-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => folds.toggle(id)}>
        {number !== undefined && <span className="fcard-num">{number}</span>}
        <span className="fcard-text"><span className="fcard-name">{title}</span>{summary && <span className="fcard-sum">{summary}</span>}</span>
        {aside && <span className="fcard-aside">{aside}</span>}{icons.chev}</button></div>
    {open && <div className="fcard-body" id={bodyId}>{children}{footer && <div className="fcard-foot">{footer}</div>}</div>}
  </div>;
}

// A modal dialog's keyboard behaviour: focus moves into it (unless a control there already has it), Tab stays inside,
// Escape closes it, and focus goes back where it was. Put the returned ref on the element with role="dialog".
export function useDialog(onClose) {
  const ref = useRef(null), closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const dialog = ref.current, previous = document.activeElement;
    if (!dialog) return undefined;
    const focusables = () => [...dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((element) => !element.disabled && element.offsetParent !== null);
    if (!dialog.contains(document.activeElement)) focusables()[0]?.focus();
    const onKey = (keyEvent) => {
      if (keyEvent.key === 'Escape' && closeRef.current) { keyEvent.stopPropagation(); closeRef.current(); return; }
      if (keyEvent.key !== 'Tab') return;
      const list = focusables(), first = list[0], last = list[list.length - 1];
      if (keyEvent.shiftKey && document.activeElement === first) { keyEvent.preventDefault(); last?.focus(); }
      else if (!keyEvent.shiftKey && document.activeElement === last) { keyEvent.preventDefault(); first?.focus(); }
    };
    dialog.addEventListener('keydown', onKey);
    return () => { dialog.removeEventListener('keydown', onKey); if (previous?.isConnected) previous.focus(); };
  }, []);
  return ref;
}

// Accounts whose mail or calendar didn't load, each with why and a way to fix it (see controllers/accountProblems.js)
export function AccountProblems({ part }) {
  const problems = problemsWith(part);
  if (!problems.length) return null;
  const openSettings = () => { state.backTo = state.view; state.view = 'setup'; state.fromSettings = true; render(); };
  return problems.map(({ account, message }) => <div key={account.id} className="ctx-box warn acct-problem" role="status">
    <b>Can't load {part} from {shownAddress(account.email)}.</b>
    <details><summary>Why, and how to fix it</summary><p>{message}</p></details>
    <div className="row"><SignInButton className="btn tiny" onClick={async () => { state.config = await api.accountReconnect(account.id); render(); await loadAll(); }}>Sign in again</SignInButton>
      <button className="btn tiny ghost" onClick={openSettings}>Settings</button></div>
  </div>);
}

// A button for something that can't be undone (delete, disconnect): the first click asks, inline, with Cancel focused
// so a stray Enter changes nothing; Escape cancels too.
export function ConfirmButton({ className, children, confirm, busy = 'Working…', onConfirm, title }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button className={className} title={title} onClick={() => setAsking(true)}>{children}</button>;
  return <span className="confirm-inline" role="group" aria-label={confirm} onKeyDown={(keyEvent) => { if (keyEvent.key === 'Escape') { keyEvent.stopPropagation(); setAsking(false); } }}>
    <span className="confirm-text">{confirm}</span>
    <BusyButton className="btn tiny danger" busy={busy} onClick={async () => { await onConfirm(); setAsking(false); }}>{children}</BusyButton>
    <button className="btn tiny ghost" autoFocus onClick={() => setAsking(false)}>Cancel</button></span>;
}

// A clickable item that isn't a <button> (it holds other buttons, or sits in a grid): reachable with Tab and opened
// with Enter or Space, like a button. Keys pressed on a control inside it are left to that control.
export const pressable = (onActivate, label) => ({
  role: 'button', tabIndex: 0, 'aria-label': label, onClick: onActivate,
  onKeyDown: (keyEvent) => { if (keyEvent.target !== keyEvent.currentTarget || (keyEvent.key !== 'Enter' && keyEvent.key !== ' ')) return; keyEvent.preventDefault(); onActivate(keyEvent); },
});

export const hoverCard = (content) => ({
  onMouseEnter: (pointerEvent) => showCard({ rect: pointerEvent.currentTarget.getBoundingClientRect(), content: typeof content === 'function' ? content() : content }),
  onMouseLeave: () => showCard(null),
  onFocus: (focusEvent) => showCard({ rect: focusEvent.currentTarget.getBoundingClientRect(), content: typeof content === 'function' ? content() : content }),
  onBlur: () => showCard(null),
});
export function HoverCardLayer() {
  const [card, setCard] = useState(null);
  const box = useRef(null);
  const [place, setPlace] = useState({ left: -9999, top: -9999 });
  useEffect(() => { showCard = setCard; return () => { showCard = () => {}; }; }, []);
  // the item it belongs to can leave the screen while focused (another view), and then no blur says so
  useEffect(() => setCard(null), [state.view, state.fromSettings]);
  useLayoutEffect(() => {
    if (!card || !box.current) return;
    const { width, height } = box.current.getBoundingClientRect(), gap = 8, margin = 12;
    let left = card.rect.left, top = card.rect.bottom + gap;
    if (top + height > window.innerHeight - margin) top = Math.max(margin, card.rect.top - height - gap); // no room below: above it
    left = Math.min(Math.max(margin, left), window.innerWidth - width - margin);
    setPlace({ left, top });
  }, [card]);
  useEffect(() => { if (!card) return undefined; const hide = () => setCard(null); window.addEventListener('scroll', hide, true); return () => window.removeEventListener('scroll', hide, true); }, [card]);
  if (!card) return null;
  return <div ref={box} className="hover-card" role="tooltip" style={place}>{card.content}</div>;
}
