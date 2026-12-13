import { useEffect, useRef, useState } from 'react';
import Urgency from '../models/urgency';
import { state, api, render, store, shownAddress, toast, errorText, BusyButton, SignInButton, classNames, icons, Avatar, formatShortDate, providerName, accountOf, allTasks, taskById, tasksOn, openLink, URGENCY_TONE, capitalize, formatFileSize } from '../models/core';
import { visibleEmails, pickedCategory, inboxRows, HIDDEN_SCAMS, heads, inScope, isNoise, mutes, groupOf, groupUnread, mutedSources, selectedEmail, openMail, loadMore, loadBody, threadDocument, saveAttachment, aiKey, linkedTasks, analyze, cancelAnalysis, aiStale, setLinks, createTaskFromMail, caseFromMail, rankedTasks, setMuted, markSelectedRead, matchesQuery } from '../controllers/data';
import { FocusItem, Resizer, TaskRow, LevelChip, UrgencyPicker, AccountProblems } from './shared';
import { problemsOf } from '../controllers/accountProblems';
import { CodeForMail } from './Code';
import Categories from '../models/categories';
import { suspicionOf, isScam, markNotScam, adsCategory, categorySetup, categoryName, categoryCounts, placementOf, placementReason, chooseCategory, forgetChoice, aiSkipped, aiReadingOf, aiReadOf, savedReadOf, askForRead } from '../controllers/categories';

export default function Mail() {
  return <section className="mail">
    <div className="pane glass list-pane"><MailList /><Resizer name="w-list" direction="right" /></div>
    <div className="pane glass detail-pane"><div className="scroll" key={state.selection || ''}><DetailHead /><div id="detail-body">{selectedEmail() && <MailBody email={selectedEmail()} />}</div></div></div>
    <aside className="pane glass focus-pane">
      <div className="pane-head"><div className="ph-row"><h2>Focus</h2><span className="muted">Tasks</span></div></div>
      <div className="scroll" id="focus"><Focus /></div>
      <Resizer name="w-focus" direction="left" />
    </aside>
  </section>;
}

function MailList() {
  const { list, asana } = visibleEmails();
  const category = pickedCategory();
  const rows = category ? visibleEmails('all').list : inboxRows().filter((email) => !isNoise(email)); // for the counts on the filters
  const urgentCount = rows.filter((email) => email.urgency?.level !== 'normal').length;
  const unreadCount = rows.filter(groupUnread).length;
  const filters = [['all', 'All'], ['unread', `Unread${unreadCount ? ' ' + unreadCount : ''}`], ['urgent', `Urgent${urgentCount ? ' ' + urgentCount : ''}`], ['asana', `Muted${asana.length ? ' ' + asana.length : ''}`]];
  const setFilter = (filterKey) => { state.filter = filterKey; render(); };
  return <>
    <div className="pane-head">
      <div className="ph-row"><h2>{category?.name || 'Inbox'}</h2><span className="muted">{list.length}</span></div>
      <input aria-label="Search mail" className="field search" type="search" placeholder="Search" value={state.query} onChange={(changeEvent) => { state.query = changeEvent.target.value; render(); }} />
      {state.config.accounts.length > 1 && <select aria-label="Account" className="field acct-pick" value={state.accountFilter} onChange={(changeEvent) => { state.accountFilter = changeEvent.target.value; store.set('acctFilter', state.accountFilter); render(); }}>
        <option value="">All accounts</option>{state.config.accounts.map((account) => <option key={account.id} value={account.id}>{providerName(account.provider)} · {shownAddress(account.email)}{problemsOf(account.id).mail ? ' (not loading)' : ''}</option>)}</select>}
      <div className="seg small">{filters.map(([filterKey, label]) => <button key={filterKey} className={state.filter === filterKey ? 'on' : ''} onClick={() => setFilter(filterKey)}>{label}</button>)}
        <CategoryMenu /></div>
    </div>
    <div className="scroll" id="mail-list">
      <AccountProblems part="mail" />
      {category?.scams && <div className="ctx-box danger">These look like scams, so they're kept out of every list. Don't click their links, open attachments or reply. If one is genuine, open it and click <b>Not a scam</b>.</div>}
      {state.loading && !state.emails.length ? <div className="empty">Loading mail…</div> : <>
        {state.filter === 'all' && !category && !!asana.length && <button className="digest" onClick={() => setFilter('asana')}>
          <span className="badge a sm">a</span><span><b>{asana.length} notifications muted</b><br /><span className="muted">{mutedSources(asana)}</span></span>{icons.forward}</button>}
        {list.length ? list.map((email) => <MailItem key={email.key} email={email} />) : <div className="empty">Nothing here</div>}
        {Object.values(state.mailNext).some((nextPageCursor) => nextPageCursor !== null) ? <BusyButton className="noise-toggle" busy="Loading…" onClick={loadMore}>Load 50 more</BusyButton>
          : <p className="muted center">That's everything{state.mailDays ? ` from the last ${state.mailDays} days` : ''}</p>}
      </>}
    </div>
  </>;
}

// The last item of the filter row: a submenu of categories. Picking one narrows the inbox to it, and it adds to the
// filter beside it (Unread in Ad). The button shows the picked category; arrow keys move, Escape closes.
function CategoryMenu() {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null), triggerRef = useRef(null);
  const setup = categorySetup(), category = pickedCategory(), current = category?.id || '';
  const everything = heads(inScope()).filter((email) => !isNoise(email));
  const counts = categoryCounts(everything.filter((email) => !isScam(email))), scams = everything.filter(isScam).length, inbox = inboxRows().filter((email) => !isNoise(email)).length;
  const items = () => [...(wrapRef.current?.querySelectorAll('[role^="menuitem"]') || [])];
  const close = (refocus) => { setOpen(false); if (refocus) triggerRef.current?.focus(); };
  const pick = (categoryId) => { state.category = categoryId; store.set('mailCategory', categoryId); close(true); render(); };
  const openSettings = () => { close(false); state.backTo = state.view; state.view = 'setup'; state.fromSettings = true; render(); };
  useEffect(() => {
    if (!open) return undefined;
    (items().find((item) => item.getAttribute('aria-checked') === 'true') || items()[0])?.focus();
    const onPointer = (pointerEvent) => { if (!wrapRef.current?.contains(pointerEvent.target)) setOpen(false); };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);
  const onKey = (keyEvent) => {
    if (!open) return;
    const list = items(), index = list.indexOf(document.activeElement);
    const move = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 }[keyEvent.key];
    if (move !== undefined) { keyEvent.preventDefault(); list[(move + list.length) % list.length]?.focus(); }
    else if (keyEvent.key === 'Escape') close(true);
    else if (keyEvent.key === 'Tab') setOpen(false);
    else return;
    keyEvent.stopPropagation(); // the inbox's own arrow keys and Escape stay out of the menu
  };
  return <span className="cat-menu" ref={wrapRef} onKeyDown={onKey}>
    <button ref={triggerRef} className={classNames('cat-trigger', category && 'picked')} aria-haspopup="menu" aria-expanded={open}
      title={category ? `Showing ${category.name} only` : 'Show one category'} onClick={() => setOpen(!open)}
      aria-label={category ? `Category: ${category.name}` : 'Category'}>
      {category ? <span className="cat-trigger-name">{category.name}</span> : icons.flag}{icons.down}</button>
    {open && <div className="cat-pop glass" role="menu" aria-label="Categories">
      <button role="menuitemradio" aria-checked={!current} className="cat-opt" onClick={() => pick('')}>
        <span className="cat-tick">{!current && icons.check}</span><span className="cat-name">All categories</span><span className="cat-count">{inbox}</span>
        <span className="cat-desc muted small">Everything except ads{scams ? ' and scams' : ''}</span></button>
      {setup.categories.map((item) => <button key={item.id} role="menuitemradio" aria-checked={current === item.id} className="cat-opt" onClick={() => pick(item.id)}>
        <span className="cat-tick">{current === item.id && icons.check}</span>
        <span className="cat-name">{item.name}{item.noAi && <span className="chip gray" title="The AI doesn't read mail here">No AI</span>}</span>
        <span className="cat-count">{counts[item.id] || 0}</span>
        {item.description && <span className="cat-desc muted small">{item.description}</span>}</button>)}
      {(scams > 0 || category?.scams) && <button role="menuitemradio" aria-checked={!!category?.scams} className="cat-opt scam-opt" onClick={() => pick(HIDDEN_SCAMS)}>
        <span className="cat-tick">{category?.scams && icons.check}</span><span className="cat-name">Hidden scams</span><span className="cat-count">{scams}</span>
        <span className="cat-desc muted small">Kept out of every list. Check here if you miss an email.</span></button>}
      <div className="cat-sep" role="separator" />
      <button role="menuitem" className="cat-opt" onClick={openSettings}><span className="cat-tick">{icons.gear}</span><span className="cat-name">Edit categories and rules</span></button>
    </div>}
  </span>;
}

const SUSPICION = { scam: ['red', 'Scam'], possible_scam: ['red', 'Possible scam'], ad: ['orange', 'Suspected ad'] };
function SuspicionChip({ email }) {
  const suspicion = suspicionOf(email);
  if (!suspicion.kind) return null;
  const [tone, label] = SUSPICION[suspicion.kind];
  return <span className={classNames('chip', tone)} title={suspicion.reason}>{label}</span>;
}

// what the app suspects about the open email, and your say on it
function SuspicionNotice({ email }) {
  const suspicion = suspicionOf(email), ads = adsCategory();
  if (!suspicion.kind) return null;
  const reason = suspicion.reason ? ` ${suspicion.reason.replace(/\.?$/, '.')}` : '';
  if (suspicion.kind === 'ad') return <div className="ctx-box warn suspicion"><b>Suspected ad.</b>{reason}
    <div className="row">{ads && <BusyButton className="btn tiny" busy="Saving…" onClick={() => chooseCategory(email, ads.id, 'sender')}>Send mail from {email.fromAddress} to {ads.name}</BusyButton>}
      <BusyButton className="btn tiny ghost" busy="Saving…" onClick={() => chooseCategory(email, placementOf(email).category, 'this')}>Not an ad</BusyButton></div></div>;
  return <div className="ctx-box danger suspicion"><b>{suspicion.kind === 'scam' ? 'Looks like a scam, so it is hidden from your inbox.' : 'Possible scam.'}</b>{reason} Don't click its links, open attachments or reply until you're sure who sent it.
    <div className="row"><button className="btn tiny ghost" onClick={() => markNotScam(email)}>Not a scam</button></div></div>;
}

export function MailItem({ email }) {
  const linked = (state.links[email.key] || []).length;
  const aiAnalysis = aiReadOf(email);
  const copyCount = groupOf(email).length;
  return <button className={classNames('mail-item', `lv-${email.urgency.level}`, state.selection === email.key && 'sel', groupUnread(email) && 'unread')} onClick={() => openMail(email.key)} title={copyCount > 1 ? `${copyCount} copies of this email, shown once` : undefined}>
    <Avatar name={email.fromName} seed={email.fromAddress} />
    <span className="mi">
      <span className="mi-top"><span className="mi-from">{email.fromName}</span><span className="mi-time">{formatShortDate(email.date)}</span></span>
      <span className="mi-subj">{email.subject}</span>
      <span className="mi-snip">{aiAnalysis?.summary || email.snippet}</span>
      {state.config.accounts.length > 1 && <span className="mi-src"><span className={classNames('src', email.provider)}>{providerName(email.provider)}</span>{shownAddress(email.mailbox)}</span>}
      <span className="chips">
        {copyCount > 1 && <span className="chip gray">×{copyCount}</span>}
        {!pickedCategory() && <span className="chip gray cat-chip">{categoryName(placementOf(email).category)}</span>}
        <SuspicionChip email={email} />
        <LevelChip level={email.urgency.level} />
        {!!linked && <span className="chip blue">{icons.link}{linked}</span>}
        {!!aiAnalysis?.suggestions?.length && !linked && <span className="chip purple">{icons.spark}Task match</span>}
        {state.aiPending.has(aiKey(email)) && <span className="chip gray shimmer">Reading…</span>}
      </span>
    </span>
  </button>;
}

// Foldable section; folded, it keeps a one-line summary. What you fold is remembered.
// Which category this email is in and why; moving it asks whether that's for this conversation only or for its sender
function CategoryPicker({ email }) {
  const placement = placementOf(email), setup = categorySetup();
  const [moving, setMoving] = useState(null);
  useEffect(() => setMoving(null), [email.key]);
  const alsoNames = placement.alsoIn.map(categoryName);
  return <Fold name="cat" className="cat" head={<>{icons.flag}<b>Category</b><span className="chip gray">{categoryName(placement.category)}</span></>}
    hint={placementReason(placement) + (alsoNames.length ? ` · also in ${alsoNames.join(', ')}` : '')}>
    <p className="muted small">{placementReason(placement)}{alsoNames.length ? `. Also shows in ${alsoNames.join(', ')} because that rule says so.` : '. It shows in this category only.'}</p>
    <div className="row"><span className="muted">Move to</span>
      <select aria-label="Move to category" className="field" value={moving || placement.category} onChange={(changeEvent) => setMoving(changeEvent.target.value === placement.category ? null : changeEvent.target.value)}>
        {setup.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select>
      {placement.by.kind === 'you' && !moving && <button className="btn tiny ghost" onClick={() => forgetChoice(email)}>Let rules decide again</button>}</div>
    {moving && <div className="ctx-box"><span>Move to <b>{categoryName(moving)}</b>:</span>
      <div className="row">
        <BusyButton className="btn tiny" busy="Saving…" onClick={async () => { await chooseCategory(email, moving, 'this'); setMoving(null); }}>Only this conversation</BusyButton>
        <BusyButton className="btn tiny" busy="Saving…" onClick={async () => { await chooseCategory(email, moving, 'sender'); setMoving(null); }}>All mail from {email.fromAddress}</BusyButton>
        {Categories.domainOf(email.fromAddress) && <BusyButton className="btn tiny" busy="Saving…" onClick={async () => { await chooseCategory(email, moving, 'domain'); setMoving(null); }}>All mail from {Categories.domainOf(email.fromAddress)}</BusyButton>}
        <button className="btn tiny ghost" onClick={() => setMoving(null)}>Cancel</button></div>
      <p className="muted small">A sender rule goes to the top of your rules (Settings → Email → Categories), so it wins over the ones below it.</p></div>}
  </Fold>;
}

function Fold({ name, className, head, hint, children, openByDefault }) {
  return <details className={classNames('ctx glass-inner fold', className)} open={!!(store.get('fold:' + name) ?? openByDefault)} onToggle={(toggleEvent) => store.set('fold:' + name, toggleEvent.currentTarget.open)}>
    <summary className="ctx-head">{icons.chev}{head}{hint && <span className="fold-hint">{hint}</span>}</summary>{children && <div className="fold-body">{children}</div>}</details>;
}
// a button inside a fold header acts without folding it
const inSummary = (action) => (clickEvent) => { clickEvent.preventDefault(); clickEvent.stopPropagation(); action(); };


// which AI card an email shows: keyword matches (no assistant), reading, failed, its read, or a button to read it
function aiCardState(analysisKey, aiAnalysis) {
  if (!state.config.ai.connected) return 'keywords';
  if (state.aiPending.has(analysisKey)) return 'reading';
  if (state.aiErrors[analysisKey]) return 'failed';
  return aiAnalysis ? 'read' : 'unread';
}

// The gist without a click: urgency and what the AI made of it, then the next step, category and tasks.
// Details opens the full panels, where you change any of them.
function Brief({ email, aiState, aiAnalysis, linked, details, onDetails }) {
  const level = email.urgency.level, reasons = email.urgency.reasons.join(' · ');
  const read = aiState === 'read';
  const action = (label, onClick, className = 'btn tiny') => <button className={className} onClick={onClick}>{label}</button>;
  const [gist, gistAction] = {
    read: [aiAnalysis?.summary, null],
    reading: [<span className="muted">AI is reading…</span>, action('Stop', () => cancelAnalysis(email), 'btn tiny ghost')],
    failed: [<span className="muted">The AI couldn't read this. {reasons}</span>, action('Retry', () => analyze(email, true))],
    keywords: [<span className="muted">{reasons || 'Nothing urgent found'}</span>, null],
  }[aiState] || (aiSkipped(email)
    ? [<span className="muted">{reasons || `Not read by the AI: ${aiReadingOf(email).why}`}</span>, null]
    : [<span className="muted">{reasons || 'Not read by the AI yet'}</span>, action('Analyse', () => analyze(email, true))]);
  const next = read && aiAnalysis.action_needed && aiAnalysis.action_needed !== 'None' ? aiAnalysis.action_needed : '';
  const linkedIds = new Set(linked.map((task) => task.gid));
  const maybe = read ? aiAnalysis.suggestions.filter((suggestion) => !linkedIds.has(suggestion.task_gid)).map((suggestion) => taskById(suggestion.task_gid)).find(Boolean) : null;
  const tasksFact = !tasksOn() ? null : linked.length ? `Linked: ${linked.map((task) => task.name).join(', ')}` : maybe ? `Might belong to ${maybe.name}` : 'No linked task';
  const facts = [categoryName(placementOf(email).category), tasksFact].filter(Boolean);
  return <div className="brief ctx glass-inner">
    <span className={classNames('chip', URGENCY_TONE[level] || 'gray')} title={read ? aiAnalysis.urgency_reason || reasons : reasons || 'Automatic'}>{capitalize(level)}</span>
    <div className="brief-body">
      <div className="brief-main"><span className="brief-gist">{gist}</span>{gistAction}</div>
      {next && <p className="brief-next"><span className="muted">Next</span> {next}</p>}
      <div className="brief-meta">{facts.map((fact, index) => <span key={index}>{fact}</span>)}
        <button className="link-btn brief-more" aria-expanded={details} onClick={onDetails}>{details ? 'Hide details' : 'Details'}{icons.chev}</button></div>
    </div>
  </div>;
}

export function DetailHead() {
  const [linkQuery, setLinkQuery] = useState(''); // the pane remounts per email, so this resets
  const [details, setDetails] = useState(() => !!store.get('mail:details')); // the full panels under the brief, remembered
  const email = selectedEmail();
  if (!email) return <div className="empty big">Select an email<br /><span className="muted">Urgent mail is marked red. Linked tasks and Jira issues show up here.</span></div>;
  const linked = linkedTasks(email);
  const linkedSet = new Set(linked.map((task) => task.gid));
  const analysisKey = aiKey(email), aiAnalysis = aiReadOf(email);
  const link = (gid) => { setLinkQuery(''); setLinks(email.key, [...(state.links[email.key] || []), gid]); };
  const linkButton = (task) => <button className="btn tiny" onClick={() => link(task.gid)}>Link</button>;

  let aiCard;
  switch (aiCardState(analysisKey, aiAnalysis)) {
    case 'keywords': {
      const local = Urgency.matchTasks(email, allTasks()).filter((task) => !linkedSet.has(task.gid));
      aiCard = <Fold name="ai" head={<>{icons.spark}<b>Suggestions</b></>} hint={local.length ? `${local.length} possible task${local.length > 1 ? 's' : ''}` : 'No obvious matching task'} openByDefault>
        <p className="muted">Keyword match. Add an AI assistant in Settings for better advice.</p>{local.map((task) => <TaskRow key={task.gid} task={task}>{linkButton(task)}</TaskRow>)}</Fold>;
      break;
    }
    case 'reading': {
      aiCard = <Fold name="ai" className="ai" head={<>{icons.spark}<b>AI context</b><button className="btn tiny ghost" onClick={inSummary(() => cancelAnalysis(email))}>Stop</button></>} hint="Reading…" openByDefault><div className="shimmer-lines"><i /><i /><i /></div></Fold>;
      break;
    }
    case 'failed': {
      aiCard = <Fold name="ai" className="ai" head={<>{icons.spark}<b>AI context</b><button className="btn tiny" onClick={inSummary(() => analyze(email, true))}>Retry</button></>} hint={state.aiErrors[analysisKey]} openByDefault><p className="muted">{state.aiErrors[analysisKey]}</p></Fold>;
      break;
    }
    case 'read': {
      const suggestions = aiAnalysis.suggestions.filter((suggestion) => !linkedSet.has(suggestion.task_gid));
      aiCard = <Fold name="ai" className="ai" hint={aiAnalysis.summary} openByDefault
        head={<>{icons.spark}<b>AI context</b><span className={classNames('chip', URGENCY_TONE[aiAnalysis.urgency])}>{capitalize(aiAnalysis.urgency)}</span><button className="btn tiny ghost" onClick={inSummary(() => analyze(email, true))} title="Analyse again">{icons.refresh}</button></>}>
        <p className="summary">{aiAnalysis.summary}</p>
        <p className="muted">{aiAnalysis.urgency_reason}{aiAnalysis.action_needed && aiAnalysis.action_needed !== 'None' && <> · <b>Next:</b> {aiAnalysis.action_needed}</>}</p>
        {aiAnalysis.by && <p className="muted small" title={aiAnalysis.reason || ''}>Read by {aiAnalysis.by}{aiAnalysis.model && aiAnalysis.model !== 'default' ? ` (${aiAnalysis.model})` : ''}{aiAnalysis.reason ? ` · ${aiAnalysis.reason}` : ''}{aiAnalysis.readOn ? ` · ${aiAnalysis.readOn}` : ''}</p>}
        {aiStale(email, aiAnalysis) && <p className="muted small">Read before today or before its tasks' due dates changed. Click ↻ to read it again.</p>}
        {suggestions.length ? <><div className="sub">Might belong to</div>{suggestions.map((suggestion) => { const task = taskById(suggestion.task_gid); return task && <div key={task.gid}>
          <TaskRow task={task}><span className={classNames('conf', suggestion.confidence)} title={suggestion.reason}>{suggestion.confidence}</span>{linkButton(task)}</TaskRow><p className="reason">{suggestion.reason}</p></div>; })}</>
          : <p className="muted">No existing task looks related.</p>}
        {aiAnalysis.new_task?.suggested && state.config.asana.connected && <div className="row"><span className="muted">No task yet: “{aiAnalysis.new_task.name}”</span><BusyButton className="btn tiny" busy="Creating…" onClick={() => createTaskFromMail(email, aiAnalysis.new_task.name)}>Create task</BusyButton></div>}
      </Fold>;
      break;
    }
    default: {
      aiCard = aiSkipped(email)
        ? <Fold name="ai" className="ai" head={<>{icons.spark}<b>AI context</b>
            {savedReadOf(email) && <button className="btn tiny ghost" title="A reading saved earlier, before this mail was kept away from the AI: showing it costs nothing" onClick={inSummary(() => askForRead(email))}>Show the earlier read</button>}
            <button className="btn tiny ghost" onClick={inSummary(() => { askForRead(email); analyze(email, true); })}>Read with AI anyway</button></>} hint={`Not read, so it costs no tokens: ${aiReadingOf(email).why}`} />
        : <Fold name="ai" className="ai" head={<>{icons.spark}<b>AI context</b><button className="btn tiny" onClick={inSummary(() => analyze(email, true))}>Analyse</button></>} hint="Not read yet" openByDefault />;
    }
  }

  const unlinked = allTasks().length - linked.length;
  const hits = linkQuery.trim() ? allTasks().filter((task) => !linkedSet.has(task.gid) && matchesQuery(task, linkQuery)) : [];
  const account = accountOf(email.accountId);
  const muted = isNoise(email);
  return <>
    {account && (!account.canModify || account.needsReconnect) && <div className="ctx glass-inner"><div className="row" style={{ margin: 0 }}>
      <span>{account.needsReconnect ? `Sign-in for ${shownAddress(account.email)} expired.` : 'Reconnect Google once so opening an email marks it read in Gmail.'}</span>
      <SignInButton className="btn tiny primary" onClick={async () => { state.config = await api.accountReconnect(account.id); render(); markSelectedRead(); }}>Reconnect</SignInButton></div></div>}
    <div className="d-head">
      <h1>{email.subject}</h1>
      <div className="d-from"><Avatar name={email.fromName} seed={email.fromAddress} />
        <span><b>{email.fromName}</b> <span className="muted">{email.fromAddress}</span><br /><span className="muted">{email.date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · to <span className={classNames('src', email.provider)}>{providerName(email.provider)}</span> {shownAddress(email.mailbox)}</span></span></div>
      <div className="row"><button className="btn ghost tiny" onClick={openLink(email.webUrl)}>{icons.externalLink}Open in {providerName(email.provider)}</button>
        <BusyButton className="btn ghost tiny" busy="Saving…" onClick={async () => { await setMuted(muted ? state.muted.filter((mutedSender) => !mutes(email.fromAddress, mutedSender)) : [...state.muted, email.fromAddress]); toast(muted ? 'Sender unmuted' : 'Sender muted. Manage the list in Settings'); }}>{muted ? 'Unmute sender' : 'Mute sender'}</BusyButton>
        {state.config.asana.connected && <BusyButton className="btn ghost tiny" busy="Creating…" onClick={() => createTaskFromMail(email)}>Create Asana task</BusyButton>}
        {state.config.salesforce.connected && <button className="btn ghost tiny" onClick={() => caseFromMail(email)}>Create Salesforce case</button>}</div>
    </div>
    <SuspicionNotice email={email} />
    <Brief email={email} aiState={aiCardState(analysisKey, aiAnalysis)} aiAnalysis={aiAnalysis} linked={linked} details={details}
      onDetails={() => { store.set('mail:details', !details); setDetails(!details); }} />
    {details && <>
    <Fold name="urg" className="urg" head={<>{icons.flag}<b>Urgency</b><span className={classNames('chip', URGENCY_TONE[email.urgency.level] || 'gray')}>{capitalize(email.urgency.level)}</span></>} hint={email.urgency.reasons.join(' · ') || 'Automatic'} openByDefault={false}>
      <div className="chips">{email.urgency.reasons.map((reason) => <span key={reason} className={classNames('chip', URGENCY_TONE[email.urgency.level])}>{reason}</span>)}</div>
      <UrgencyPicker kind="threads" itemKey={email.key} label="This email" autoLevel={email.urgency.manual === 'thread' ? email.urgency.auto?.level : null} />
      <UrgencyPicker kind="senders" itemKey={email.fromAddress} label={`All mail from ${email.fromName}`} />
    </Fold>
    <CategoryPicker email={email} />
    {aiCard}
    {tasksOn() && <Fold name="link" className="links" head={<>{icons.link}<b>Linked tasks</b><span className="count-pill">{linked.length}</span></>} hint={linked.map((task) => task.name).join(' · ') || 'None yet'} openByDefault>
      {linked.length ? linked.map((task) => <TaskRow key={task.gid} task={task}><button className="btn tiny ghost" onClick={() => setLinks(email.key, (state.links[email.key] || []).filter((linkedGid) => linkedGid !== task.gid))}>Unlink</button></TaskRow>)
        : <p className="muted">None yet. Saved on this computer.</p>}
      {unlinked > 0 && <>
        <input aria-label="Search tasks to link" className="field search" type="search" placeholder={`Search your ${unlinked} tasks and issues to link…`} value={linkQuery} onChange={(changeEvent) => setLinkQuery(changeEvent.target.value)} style={{ marginTop: 10 }} />
        {linkQuery.trim() && <div className="search-results">
          {hits.slice(0, 8).map((task) => <TaskRow key={task.gid} task={task}>{linkButton(task)}</TaskRow>)}
          {hits.length > 8 && <p className="muted">{hits.length - 8} more, keep typing to narrow down</p>}
          {!hits.length && <p className="muted">No matching task</p>}</div>}
      </>}
    </Fold>}
    </>}
    <CodeForMail email={email} />
  </>;
}

// the conversation in a sandboxed iframe: no scripts, no same-origin
export function MailBody({ email }) {
  const [conversation, setConversation] = useState(null);
  useEffect(() => {
    let live = true;
    setConversation(null);
    loadBody(email).then((body) => live && setConversation({ html: threadDocument(body), files: threadFiles(body) }), (error) => live && setConversation({ error: errorText(error) }));
    return () => { live = false; };
  }, [email.key]);
  if (!conversation) return <div className="paper loading">Loading…</div>;
  if (conversation.error) return <div className="paper loading">{conversation.error}</div>;
  return <>
    {!!conversation.files.length && <div className="mail-att"><div className="sub">Attachments {conversation.files.length}</div>
      {conversation.files.map((attachment, index) => <a key={index} href="#" className="att-file" title={`Download ${attachment.name}`}
        onClick={(event) => { event.preventDefault(); saveAttachment(email, attachment).catch((error) => toast(errorText(error))); }}>
        {icons.clip}<span>{attachment.name}</span><span className="muted">{attachment.size ? formatFileSize(attachment.size) : ''}</span></a>)}</div>}
    <iframe className="paper" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={conversation.html} title="Email conversation" />
  </>;
}

// newest first; a file forwarded again further down the thread is listed once
const threadFiles = (body) => [...new Map([...body.messages].reverse().flatMap((message) => message.files)
  .map((attachment) => [`${attachment.name}|${attachment.size}`, attachment])).values()];

function Focus() {
  if (!tasksOn()) return <div className="empty">Connect Asana, Jira, monday.com or a code host in Settings to see tasks here.</div>;
  const rated = rankedTasks();
  const signalTasks = rated.filter((rankedTask) => rankedTask.signal.signal), noise = rated.filter((rankedTask) => !rankedTask.signal.signal);
  return <>
    {signalTasks.length ? signalTasks.map((rankedTask) => <FocusItem key={rankedTask.task.gid} {...rankedTask} />) : <div className="empty">All clear</div>}
    {!!noise.length && <button className="noise-toggle" onClick={() => { state.showNoise = !state.showNoise; render(); }}>{state.showNoise ? 'Hide' : 'Show'} {noise.length} quiet tasks</button>}
    {state.showNoise && <div className="noise">{noise.map((rankedTask) => <FocusItem key={rankedTask.task.gid} {...rankedTask} />)}</div>}
  </>;
}
