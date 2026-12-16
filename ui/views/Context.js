// The Context panel in a task's detail: the task's shared context, the same record an assistant gets when you hand
// the task off. Your items, facts from sources and assistants' suggestions are shown apart; every fact says where
// it came from and when that was read; what's stale or missing is listed at the top.
import { useEffect, useState } from 'react';
import { state, BusyButton, classNames, icons, openLink } from '../models/core';
import { SECTIONS, WITH_STATUS, loadContext, refreshContext, editContext, toggleHistory, restoreRevision, togglePreview } from '../controllers/context';
import { ConfirmButton, Fold, inSummary } from './shared';

const when = (time) => new Date(time).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const AUTHOR = { you: 'you', refresh: 'a refresh', handoff: 'a handoff' };

function Origin({ item, sources }) {
  if (item.origin === 'human') return <span className="chip blue" title={item.confirmedFrom ? `You confirmed a suggestion from ${item.confirmedFrom.provider || 'an assistant'}` : `Written by you, ${when(item.at)}`}>You</span>;
  const source = sources.find((candidate) => candidate.id === item.sourceId);
  if (item.origin === 'ai') return <span className="chip purple" title={`Suggested by ${item.provider}${item.model ? ` (${item.model})` : ''} from ${source?.label || 'a source'}; not confirmed by you`}>{item.provider} suggests</span>;
  return <a href="#" className={classNames('chip', source?.status === 'failed' ? 'orange' : 'gray')} title={`${source?.label || item.sourceId}${source?.readAt ? `, read ${when(source.readAt)}` : ''}`} onClick={source?.ref ? openLink(source.ref) : (clickEvent) => clickEvent.preventDefault()}>
    {source?.kind === 'email' ? 'Email' : source?.kind === 'code' ? 'Code' : 'Task'}</a>;
}

// a long note shows its first two lines until you ask for the rest
const isLong = (text) => text.length > 140 || text.split('\n').length > 2;

// what a folded section says about itself: how far along it is or its first note, and suggestions waiting on you
function sectionHint(section, items) {
  const yours = items.filter((item) => item.origin === 'human');
  const suggested = items.filter((item) => item.origin === 'ai').length;
  const done = yours.filter((item) => item.status === 'done').length;
  const gist = WITH_STATUS.has(section) && yours.length ? `${done} of ${yours.length} done` : items[0].text;
  return suggested ? `${suggested} to confirm · ${gist}` : gist;
}

function Item({ gid, item, sources }) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const human = item.origin === 'human';
  return <div className={classNames('ctx-item', item.origin)}>
    {human && WITH_STATUS.has(item.section) ? <input type="checkbox" checked={item.status === 'done'} title="Done" onChange={() => editContext(gid, [{ op: 'edit', id: item.id, status: item.status === 'done' ? 'open' : 'done' }])} /> : <span className="ctx-dot" />}
    {editing ? <textarea aria-label="Edit note" className="field" autoFocus defaultValue={item.text} rows={Math.min(6, item.text.split('\n').length + 1)}
      onKeyDown={async (keyEvent) => {
        if (keyEvent.key === 'Escape') setEditing(false);
        if (keyEvent.key === 'Enter' && (keyEvent.ctrlKey || keyEvent.metaKey) && await editContext(gid, [{ op: 'edit', id: item.id, text: keyEvent.target.value }])) setEditing(false);
      }} onBlur={async (blurEvent) => { if (blurEvent.target.value !== item.text) await editContext(gid, [{ op: 'edit', id: item.id, text: blurEvent.target.value }]); setEditing(false); }} />
      : <div className="ctx-body"><span className={classNames('ctx-text', item.status === 'done' && 'done', isLong(item.text) && !expanded && 'clamp')}>{item.text}{item.truncated && <span className="muted"> (cut)</span>}</span>
        {isLong(item.text) && <button className="link-btn" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Show more'}</button>}</div>}
    <span className="ctx-meta"><Origin item={item} sources={sources} />
      {human && !editing && <><button className="link-btn" onClick={() => setEditing(true)}>Edit</button><ConfirmButton className="link-btn" confirm="Remove this note?" busy="Removing…" onConfirm={() => editContext(gid, [{ op: 'remove', id: item.id }])}>Remove</ConfirmButton></>}
      {item.origin === 'ai' && <><button className="link-btn" onClick={() => editContext(gid, [{ op: 'confirm', id: item.id }])}>Confirm</button><button className="link-btn" onClick={() => editContext(gid, [{ op: 'remove', id: item.id }])}>Dismiss</button></>}
    </span>
  </div>;
}

function AddItem({ gid }) {
  const [section, setSection] = useState('goals');
  const [text, setText] = useState('');
  const add = async () => { if (text.trim() && await editContext(gid, [{ op: 'add', section, text }])) setText(''); };
  return <div className="row ctx-add">
    <select className="field" value={section} onChange={(changeEvent) => setSection(changeEvent.target.value)} aria-label="Section">{SECTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
    <input aria-label="New note" className="field" value={text} placeholder="Add a goal, decision, constraint…" onChange={(changeEvent) => setText(changeEvent.target.value)} onKeyDown={(keyEvent) => keyEvent.key === 'Enter' && add()} />
    <button className="btn tiny" disabled={!text.trim()} onClick={add}>Add</button>
  </div>;
}

export function ContextPanel({ gid }) {
  useEffect(() => { if (state.context?.gid !== gid) loadContext(gid); }, [gid]);
  const context = state.context?.gid === gid ? state.context : null;
  if (!context || context.loading) return <><div className="sub">Context</div><div className="shimmer-lines"><i /><i /></div></>;
  if (context.error) return <><div className="sub">Context</div><p className="muted">{context.error}</p></>;
  const data = context.data;
  const actions = <span className="ctx-actions">
    <BusyButton className="btn tiny" busy="Reading…" onClick={inSummary(() => refreshContext(gid))} title="Read the task, its linked emails and code again. Your items are kept">{icons.refresh}{data ? 'Refresh' : 'Build context'}</BusyButton>
    {data && <><button className={classNames('btn tiny ghost', context.history && 'on')} onClick={inSummary(() => toggleHistory(gid))}>History</button>
      <button className={classNames('btn tiny ghost', context.preview?.format === 'markdown' && 'on')} onClick={inSummary(() => togglePreview(gid, 'markdown'))} title="Exactly what an assistant receives">Preview</button>
      <button className={classNames('btn tiny ghost', context.preview?.format === 'json' && 'on')} onClick={inSummary(() => togglePreview(gid, 'json'))}>JSON</button></>}
  </span>;
  if (!data) return <><div className="sub ctx-head">Context{actions}</div><p className="muted">No shared context yet. Build it to collect this task's details, linked emails and code in one place you and an assistant can both read. Then add goals, acceptance criteria and decisions.</p></>;
  const { record, assessment } = data;
  const sections = SECTIONS.map(([section, label]) => {
    const items = record.items.filter((item) => item.section === section);
    return { section, label, items: ['human', 'ai', 'source'].flatMap((origin) => items.filter((item) => item.origin === origin)) };
  }).filter(({ items }) => items.length);
  // folded, the panel still says what the task is for, how far along it is and whether it's out of date
  const hint = [assessment.stale && 'Out of date', ...sections.filter(({ section }) => section === 'goals' || section === 'acceptanceCriteria').map(({ section, items }) => sectionHint(section, items))].filter(Boolean).join(' · ');
  return <Fold name="context" className="ctx-panel" openByDefault hint={hint} head={<><b>Context</b>{actions}</>}>
    <p className="muted small">Revision {data.revision} · {when(data.savedAt)} by {AUTHOR[data.author] || data.author}</p>
    {context.busy && <p className="muted small">{context.busy}</p>}
    {assessment.notes.length > 0 && <ul className={classNames('ctx-notes', assessment.stale && 'stale')}>{assessment.notes.map((note, index) => <li key={index} className={note.level}>{note.text}</li>)}</ul>}
    {context.history && <div className="ctx-box"><b>Revisions</b> (the newest 50 are kept; restoring adds a new revision)
      {context.history.map((row) => <div key={row.revision} className="row ctx-rev"><span>#{row.revision} · {when(row.savedAt)} · {AUTHOR[row.author] || row.author} · {row.summary}</span>
        {row.revision !== data.revision && <button className="btn tiny ghost" onClick={() => restoreRevision(gid, row.revision)}>Restore</button>}</div>)}</div>}
    {context.preview && <div className="ctx-box"><span className="muted small">{context.preview.format === 'json' ? context.preview.fileName : 'CONTEXT.md'} · export {context.preview.exportId}. An assistant gets this, minus anything it isn't allowed to see.</span>
      <pre className="ctx-pre">{context.preview.format === 'json' ? context.preview.json : context.preview.markdown}</pre></div>}
    {sections.map(({ section, label, items }) => <Fold key={section} name={`context:${section}`} className="ctx-section" hint={sectionHint(section, items)}
      head={<><span className="ctx-label">{label}</span><span className="count-pill">{items.length}</span></>}>
      {items.map((item) => <Item key={item.id} gid={gid} item={item} sources={record.sources} />)}</Fold>)}
    <AddItem gid={gid} />
  </Fold>;
}
