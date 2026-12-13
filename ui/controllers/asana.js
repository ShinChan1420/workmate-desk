// Asana: tasks, boards, sections, completing and moving tasks, comments, the Completed view and attachments.
// Split out of data.js by feature; functions still change `state` and then call render() (see core.js).
import Sources from '../models/sources';
import { state, api, render, latest, toast, errorText, DAY, taskById, allTasks, isJira, isMonday, isIssue, issuesOn, refreshAll, update, setKey, markCompleted, unmarkCompleted, recentlyCompleted } from '../models/core';
import { loadTaskTime } from './everhour';
import { JIRA_FIELDS, moveJira, openJira, transitionJira } from './jira';
import { completeMonday, moveMonday } from './monday';
import { completeIssue, gotoCode, moveIssue } from './code';
import { isCodeBoard, isCard, loadCodeBoard, moveCard, completeCard, openCard } from './codeBoards';
import { baseSubject, mailNotes } from './mail';
import { setLinks } from './triage';

// ---------- Asana ----------
// boards the app builds itself; any other board is an Asana project
export const OWN_BOARDS = ['my', 'jira', 'monday', 'issues'];
const DEPENDENCY_FIELDS = ['name', 'completed', 'assignee.name', 'permalink_url'];
const TASK_FIELDS = ['name,start_on,due_on,due_at,notes,permalink_url,modified_at,projects.name,assignee_section.name,assignee.name,assignee.gid,parent.name,parent.projects.name,custom_fields.name,custom_fields.enum_value.name,custom_fields.enum_value.color',
  ...DEPENDENCY_FIELDS.map((field) => `dependencies.${field}`), ...DEPENDENCY_FIELDS.map((field) => `dependents.${field}`)].join(',');
export const openDependencies = (list) => (list || []).filter((dependency) => !dependency.completed);
export const taskUrl = (task) => task.permalink_url || `https://app.asana.com/0/0/${task.gid}/f`;

// ponytail: stops at maxPages*100 items; raise maxPages if someone has more
export async function asanaAll(path, maxPages = 20) {
  let items = [], offset = '';
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    const response = await api.asana(`${path}${path.includes('?') ? '&' : '?'}limit=100${offset ? '&offset=' + offset : ''}`);
    items = items.concat(response.data);
    offset = response.next_page?.offset;
    if (!offset) break;
  }
  return items;
}

// every incomplete task in the user's My Tasks list, in My Tasks order
export async function loadTasks() {
  const workspaceGid = state.config.asana.workspaceGid;
  if (!state.config.asana.connected || !workspaceGid) { state.tasks = []; state.boards = []; return; }
  if (!state.userTaskList) state.userTaskList = (await api.asana(`/users/me/user_task_list?workspace=${workspaceGid}`)).data.gid;
  const [tasks, mySections] = await Promise.all([
    asanaAll(`/user_task_lists/${state.userTaskList}/tasks?completed_since=now&opt_fields=${TASK_FIELDS}`),
    api.asana(`/projects/${state.userTaskList}/sections?opt_fields=name`).catch(() => ({ data: [] })),
  ]);
  state.tasks = tasks;
  state.tasksLoaded = true;
  state.mySections = mySections.data;
  // every board I have an open task on, busiest first
  const boards = new Map();
  for (const task of tasks) for (const project of boardsOf(task)) {
    const board = boards.get(project.gid) || { gid: project.gid, name: project.name, taskCount: 0 };
    board.taskCount++; boards.set(project.gid, board);
  }
  state.boards = [...boards.values()].sort((firstBoard, secondBoard) => secondBoard.taskCount - firstBoard.taskCount || firstBoard.name.localeCompare(secondBoard.name));
}

// a subtask has no project of its own; it lives on its parent's board
export const boardsOf = (task) => (task.projects?.length ? task.projects : task.parent?.projects || []);

// moves on their way to Asana, and how many have finished: a board read that overlaps one is out of date
let movesPending = 0, movesFinished = 0;

// the open Asana project board is re-read along with the task lists, so changes made in Asana show up
export function refreshBoard() {
  const { board, boardSource } = state;
  if (!board || board.loading || board.source !== boardSource || OWN_BOARDS.includes(boardSource) || isCodeBoard(boardSource)) return undefined;
  return loadBoard(boardSource, true);
}

// quiet: swap in the new cards when they arrive, without a loading state or an error message
export async function loadBoard(boardSource, quiet = false) {
  if (state.doneView && state.boardSource !== boardSource) { state.boardSource = boardSource; loadDone(); }
  state.boardSource = boardSource;
  if (OWN_BOARDS.includes(boardSource)) { render(); return; }
  if (isCodeBoard(boardSource)) return loadCodeBoard(boardSource);
  if (!quiet) { state.board = { source: boardSource, loading: true, columns: [] }; render(); }
  const isNewest = latest('board'), movesBefore = movesFinished;
  try {
    const [sections, tasks] = await Promise.all([
      api.asana(`/projects/${boardSource}/sections?opt_fields=name`),
      asanaAll(`/projects/${boardSource}/tasks?completed_since=now&opt_fields=${TASK_FIELDS},memberships.section.gid,memberships.project.gid`),
    ]);
    const columns = sections.data.map((section) => ({ gid: section.gid, name: section.name, tasks: [] }));
    const byGid = new Map(columns.map((column) => [column.gid, column]));
    // the whole team's tasks; the board narrows them to mine in Me view
    const myUserGid = state.config.asana.user?.gid;
    const mine = new Set(state.tasks.map((task) => task.gid));
    const columnByTaskGid = new Map(), placed = new Set();
    for (const task of tasks.filter((candidate) => !recentlyCompleted(candidate.gid))) {
      const column = byGid.get(task.memberships?.find((membership) => membership.project?.gid === boardSource)?.section?.gid);
      if (column) columnByTaskGid.set(task.gid, column);
      const isMine = task.assignee?.gid === myUserGid || mine.has(task.gid);
      task.mine = isMine;
      task.blocksMe = !isMine && (task.dependents || []).some((dependent) => mine.has(dependent.gid));
      task.waitsOnMe = !isMine && (task.dependencies || []).some((dependency) => mine.has(dependency.gid));
      if (column) { column.tasks.push(task); placed.add(task.gid); }
    }
    // my subtasks go in their parent's column (the project endpoint only lists top-level tasks)
    for (const task of state.tasks) if (!placed.has(task.gid) && task.parent && columnByTaskGid.has(task.parent.gid)) columnByTaskGid.get(task.parent.gid).tasks.push({ ...task, mine: true });
    if (quiet && (!isNewest() || movesPending || movesFinished !== movesBefore || state.dragging)) return;
    if (state.boardSource === boardSource) state.board = { source: boardSource, loading: false, columns };
  } catch (error) {
    if (quiet) return; // keep the cards on screen; the next refresh tries again
    toast(errorText(error)); state.board = { source: boardSource, loading: false, columns: [] };
  }
  render();
}

// My Tasks board: the user's own sections, in their order
export function myColumns() {
  const columns = new Map(state.mySections.map((section) => [section.gid, { gid: section.gid, name: section.name, tasks: [] }]));
  for (const task of state.tasks) {
    const section = task.assignee_section || { gid: 'none', name: 'Untitled section' };
    if (!columns.has(section.gid)) columns.set(section.gid, { gid: section.gid, name: section.name, tasks: [] });
    columns.get(section.gid).tasks.push(task);
  }
  return [...columns.values()];
}

// Board order of preference: the default you starred, else your busiest board; My Tasks only as the last resort
export const homeBoard = () => state.defaultBoard || state.boards[0]?.gid || (state.config.asana.connected ? 'my' : state.config.jira.connected ? 'jira' : state.config.monday?.connected ? 'monday' : issuesOn() ? 'issues' : 'my');
function boardForTask(gid) {
  if (isJira(gid)) return 'jira';
  if (isMonday(gid)) return 'monday';
  const task = state.tasks.find((candidate) => candidate.gid === gid) || (state.board?.columns || []).flatMap((column) => column.tasks).find((candidate) => candidate.gid === gid);
  const boardGids = new Set(task ? boardsOf(task).map((project) => project.gid) : []);
  if (boardGids.has(homeBoard())) return homeBoard();
  if (state.boardSource !== 'my' && boardGids.has(state.boardSource)) return state.boardSource; // already looking at a board it's on
  return state.boards.find((board) => boardGids.has(board.gid))?.gid || [...boardGids][0] || 'my';
}
const ISSUES_BOARD = 'GitHub and Azure: assigned to you';
export const allBoards = () => [...state.boards, ...(state.config.jira.connected ? [{ gid: 'jira', name: 'Jira: my issues', taskCount: state.jira.length }] : []),
  ...(state.config.monday?.connected ? [{ gid: 'monday', name: 'monday.com: my items', taskCount: state.monday.length }] : []),
  ...(state.codeBoards || []), ...(issuesOn() ? [{ gid: 'issues', name: ISSUES_BOARD, taskCount: allTasks().filter((task) => isIssue(task.gid)).length }] : []),
  ...(state.config.asana.connected ? [{ gid: 'my', name: 'My Tasks', taskCount: state.tasks.length }] : [])]; // My Tasks is always the last choice
export const boardName = (gid) => allBoards().find((board) => board.gid === gid)?.name || ({ jira: 'Jira: my issues', monday: 'monday.com: my items', issues: ISSUES_BOARD }[gid] || 'My Tasks');

// first visit to Tasks this session opens the default board
export function showTasks() {
  state.view = 'tasks';
  if (!state.boardOpened) { state.boardOpened = true; if (homeBoard() !== 'my') { loadBoard(homeBoard()); return; } state.homeBoardPending = true; }
  render();
}

export async function gotoTask(gid) {
  if (isMonday(gid)) return openTask(gid);
  if (state.ui.widget) state.ui = await api.widget(false);
  if (isIssue(gid)) return gotoCode(gid);
  state.view = 'tasks'; state.boardOpened = true; state.homeBoardPending = false;
  const target = boardForTask(gid);
  if (target !== 'my' && (state.boardSource !== target || !state.board || state.board.source !== target)) loadBoard(target); else { state.boardSource = target; render(); }
  openTask(gid);
}

// close the detail panel: the board gets the full width again
export function closeTask() { state.taskSelection = null; state.taskDetail = null; state.files = []; render(); }

export async function openTask(gid) {
  if (isMonday(gid)) { const url = taskById(gid)?.permalink_url; if (url) api.open(url); return undefined; } // no detail panel yet: it opens in monday.com
  if (isIssue(gid) || isCard(gid)) return openCard(gid);
  const isNewest = latest('taskDetail'); // a newer open of any item, or this one again, wins
  if (isJira(gid)) return openJira(gid);
  state.taskSelection = gid; state.files = []; state.taskDetail = { gid, loading: true };
  loadAttachments(gid);
  loadTaskTime(gid);
  render();
  try {
    const [taskResponse, stories] = await Promise.all([
      api.asana(`/tasks/${gid}?opt_fields=${TASK_FIELDS},memberships.section.name,memberships.project.name,completed,custom_fields.resource_subtype,custom_fields.enum_options.name,custom_fields.enum_options.enabled`),
      asanaAll(`/tasks/${gid}/stories?opt_fields=type,text,created_at,created_by.name,is_edited`, 5),
    ]);
    if (isNewest()) state.taskDetail = { gid, task: taskResponse.data, comments: stories.filter((story) => story.type === 'comment') };
  } catch (error) { if (isNewest()) state.taskDetail = { gid, error: errorText(error) }; }
  render();
}

export async function createTaskFromMail(email, name) {
  name ||= baseSubject(email);
  const notes = mailNotes(email, `Subject: ${email.subject}`);
  const response = await api.asana('/tasks?opt_fields=name,due_on,due_at,notes,permalink_url,modified_at,projects.name', {
    method: 'POST',
    body: JSON.stringify({ data: { name, notes, assignee: state.config.asana.user.gid, workspace: state.config.asana.workspaceGid } }),
  });
  state.tasks = [...state.tasks, response.data]; // a new array: taskById caches by array
  await setLinks(email.key, [...(state.links[email.key] || []), response.data.gid]);
  toast(`Created “${name}” in Asana and linked it`);
}

// Asana keeps a "Status" field apart from the section: set it to the option named like the column, when there is one
async function matchStatus(gid, sectionName) {
  const { data } = await api.asana(`/tasks/${gid}?opt_fields=custom_fields.name,custom_fields.resource_subtype,custom_fields.enum_options.name,custom_fields.enum_options.color,custom_fields.enum_options.enabled`);
  const wanted = sectionName?.toLowerCase();
  for (const field of data.custom_fields || []) {
    if (field.resource_subtype !== 'enum' || !field.name.toLowerCase().includes('status')) continue;
    const option = field.enum_options.find((candidate) => candidate.enabled !== false && candidate.name.toLowerCase() === wanted);
    if (!option) continue;
    await api.asana(`/tasks/${gid}`, { method: 'PUT', body: JSON.stringify({ data: { custom_fields: { [field.gid]: option.gid } } }) });
    const detail = state.taskDetail?.task?.gid === gid ? [state.taskDetail.task] : [];
    for (const taskCopy of [...boardCopies(gid), ...detail]) {
      const copyField = (taskCopy.custom_fields || []).find((customField) => customField.gid === field.gid);
      if (copyField) copyField.enum_value = option; else (taskCopy.custom_fields ||= []).push({ gid: field.gid, name: field.name, enum_value: option });
    }
  }
}

// the card has already moved: a status that fails to save leaves it there and says so
const moved = (gid, sectionName) => matchStatus(gid, sectionName)
  .then(() => toast(`Moved to ${sectionName}`))
  .catch((error) => toast(`Moved to ${sectionName}, but couldn't set its status: ${errorText(error)}`))
  .finally(render);

// optimistic: move it on screen first, then tell Asana; put it back if Asana says no
export async function moveTask(gid, sectionGid) {
  if (isCodeBoard(state.boardSource)) return moveCard(gid, sectionGid);
  if (isJira(gid)) return moveJira(gid, sectionGid);
  if (isMonday(gid)) return moveMonday(gid, sectionGid);
  if (isIssue(gid)) return moveIssue(gid, sectionGid);
  const isMyTasks = state.boardSource === 'my';
  const columns = isMyTasks ? null : state.board.columns;
  const task = state.tasks.find((candidate) => candidate.gid === gid);
  const from = isMyTasks ? (task ? task.assignee_section || { gid: 'none' } : null) : columns.find((column) => column.tasks.some((candidate) => candidate.gid === gid));
  if (!from || from.gid === sectionGid) return;
  const name = (isMyTasks ? myColumns() : columns).find((column) => column.gid === sectionGid)?.name;
  const apply = (target) => {
    if (isMyTasks) { state.tasks.find((candidate) => candidate.gid === gid).assignee_section = target; return; }
    const sourceColumn = columns.find((column) => column.tasks.some((candidate) => candidate.gid === gid));
    const movedTask = sourceColumn.tasks.find((candidate) => candidate.gid === gid);
    sourceColumn.tasks = sourceColumn.tasks.filter((candidate) => candidate.gid !== gid);
    columns.find((column) => column.gid === target.gid).tasks.unshift(movedTask);
  };
  apply({ gid: sectionGid, name });
  render();
  movesPending++;
  try {
    await api.asana(`/sections/${sectionGid}/addTask`, { method: 'POST', body: JSON.stringify({ data: { task: gid } }) });
    await moved(gid, name);
  } catch (error) {
    apply(isMyTasks ? (from.gid === 'none' ? null : from) : { gid: from.gid });
    render();
    toast(`Couldn't move it: ${errorText(error)}`);
  } finally { movesPending--; movesFinished++; }
}

export async function loadSections(projectGid) {
  if (state.sections[projectGid]) return;
  setKey('sections', projectGid, 'loading');
  try { setKey('sections', projectGid, (await api.asana(`/projects/${projectGid}/sections?opt_fields=name`)).data); } catch { setKey('sections', projectGid, 'failed'); } // don't retry on every redraw
  render();
}

// keep the board copies of a task in step with the detail copy
const boardCopies = (gid) => [state.tasks.find((candidate) => candidate.gid === gid), ...(state.board?.columns || []).flatMap((column) => column.tasks.filter((candidate) => candidate.gid === gid))].filter(Boolean);

// boards, Focus and Priority only show open tasks
function dropTask(gid) {
  markCompleted(gid);
  state.tasks = state.tasks.filter((task) => task.gid !== gid);
  (state.board?.columns || []).forEach((column) => { column.tasks = column.tasks.filter((task) => task.gid !== gid); });
}

// Like Asana: the tick turns green and the row fades while it saves, then leaves; it stays if the save fails
export async function completeTask(gid) {
  const name = (taskById(gid) || boardCopies(gid)[0])?.name || 'task';
  update('completing', (completing) => { completing.add(gid); });
  try {
    if (isJira(gid)) await transitionJira(gid, (transition) => transition.to?.statusCategory?.key === 'done'); // also drops it from state.jira
    else if (isMonday(gid)) await completeMonday(gid);
    else if (isCard(gid) || (isIssue(gid) && !taskById(gid))) await completeCard(gid);
    else if (isIssue(gid)) await completeIssue(gid);
    else await api.asana(`/tasks/${gid}`, { method: 'PUT', body: JSON.stringify({ data: { completed: true } }) });
    dropTask(gid);
    if (state.taskSelection === gid) { if (isJira(gid)) openJira(gid); else if (state.taskDetail?.task) update('taskDetail', (detail) => { detail.task.completed = true; }); }
    toast(state.taskSelection === gid && !isJira(gid) ? `Completed "${name}". Click Completed to reopen it.` : `Completed "${name}"`);
  } catch (error) { toast(`Couldn't complete it: ${errorText(error)}`); }
  update('completing', (completing) => { completing.delete(gid); });
}

// the Completed / Mark complete button in the task panel (also reopens)
export function toggleComplete() {
  const task = state.taskDetail.task;
  return task.completed ? reopenTask(task.gid) : completeTask(task.gid);
}

// ---------- completed tasks: the board's Completed view, to look back and reopen ----------
const DONE_DAYS = 30;
export async function loadDone() {
  const boardSource = state.boardSource;
  state.done = { source: boardSource, loading: true, tasks: [] }; render();
  try {
    let tasks;
    if (boardSource === 'monday' || boardSource === 'issues' || isCodeBoard(boardSource)) tasks = []; // ponytail: no Completed view for these yet
    else if (boardSource === 'jira') {
      const response = await api.jira('/search/jql', { method: 'POST', body: JSON.stringify({ jql: `assignee = currentUser() AND statusCategory = Done AND updated >= -${DONE_DAYS}d ORDER BY updated DESC`, fields: JIRA_FIELDS, maxResults: 100 }) });
      tasks = (response.issues || []).map((issue) => ({ ...Sources.jiraTask(state.config.jira.site, issue), completed: true }));
    } else {
      // completed_since returns open tasks plus those completed since then; keep the completed ones, newest first
      const since = new Date(Date.now() - DONE_DAYS * DAY).toISOString(), myUserGid = state.config.asana.user?.gid;
      const list = await asanaAll(`${boardSource === 'my' ? `/user_task_lists/${state.userTaskList}` : `/projects/${boardSource}`}/tasks?completed_since=${since}&opt_fields=${TASK_FIELDS},completed,completed_at`, 5);
      tasks = list.filter((task) => task.completed).map((task) => ({ ...task, mine: boardSource === 'my' || task.assignee?.gid === myUserGid }))
        .sort((firstTask, secondTask) => (secondTask.completed_at || '').localeCompare(firstTask.completed_at || ''));
    }
    if (state.done.source === boardSource) state.done = { source: boardSource, loading: false, tasks };
  } catch (error) { toast(errorText(error)); if (state.done.source === boardSource) state.done = { source: boardSource, loading: false, tasks: [] }; }
  render();
}
export function setDoneView(showCompleted) {
  state.doneView = showCompleted;
  if (showCompleted) loadDone(); else render();
}

export async function reopenTask(gid) {
  const name = (state.done?.tasks.find((task) => task.gid === gid) || state.taskDetail?.task)?.name || 'task';
  update('completing', (completing) => { completing.add(gid); });
  try {
    if (isMonday(gid)) throw new Error('reopen it in monday.com');
    if (isIssue(gid) || isCard(gid)) throw new Error('reopen it in GitHub or Azure DevOps');
    if (isJira(gid)) await transitionJira(gid, (transition) => transition.to?.statusCategory?.key !== 'done');
    else await api.asana(`/tasks/${gid}`, { method: 'PUT', body: JSON.stringify({ data: { completed: false } }) });
    if (state.done) update('done', (done) => { done.tasks = done.tasks.filter((task) => task.gid !== gid); });
    if (state.taskDetail?.task?.gid === gid) update('taskDetail', (detail) => { detail.task.completed = false; });
    unmarkCompleted(gid);
    toast(`Reopened "${name}"`);
    if (!OWN_BOARDS.includes(state.boardSource)) loadBoard(state.boardSource); // back on the open board, in its section
    refreshAll(); // and back in My Tasks, Jira, Focus and Priority
  } catch (error) { toast(`Couldn't reopen it: ${errorText(error)}`); }
  update('completing', (completing) => { completing.delete(gid); });
}

export function setSection(projectGid, sectionGid) {
  const task = state.taskDetail.task;
  const membership = task.memberships.find((taskMembership) => taskMembership.project?.gid === projectGid), before = membership.section;
  membership.section = (Array.isArray(state.sections[projectGid]) ? state.sections[projectGid] : []).find((section) => section.gid === sectionGid) || { gid: sectionGid };
  if (state.boardSource === projectGid) { moveTask(task.gid, sectionGid); return; } // same as dragging the card
  render();
  api.asana(`/sections/${sectionGid}/addTask`, { method: 'POST', body: JSON.stringify({ data: { task: task.gid } }) })
    .then(() => moved(task.gid, membership.section.name))
    .catch((error) => { membership.section = before; render(); toast(`Couldn't move it: ${errorText(error)}`); });
}

// Asana puts the task in the project's first section; re-read memberships to learn which
export async function addToProject(projectGid) {
  const task = state.taskDetail.task, name = state.boards.find((board) => board.gid === projectGid)?.name || 'project';
  try {
    await api.asana(`/tasks/${task.gid}/addProject`, { method: 'POST', body: JSON.stringify({ data: { project: projectGid } }) });
    const { data } = await api.asana(`/tasks/${task.gid}?opt_fields=memberships.section.name,memberships.project.name`);
    task.memberships = data.memberships;
    boardCopies(task.gid).forEach((taskCopy) => { taskCopy.projects = [...(taskCopy.projects || []), { gid: projectGid, name }]; });
    loadSections(projectGid);
    toast(`Added to ${name}`);
  } catch (error) { toast(`Couldn't add it: ${errorText(error)}`); }
  render();
}

export function setCustomField(fieldGid, optionGid) {
  const task = state.taskDetail.task;
  const field = task.custom_fields.find((customField) => customField.gid === fieldGid), before = field.enum_value;
  const setAll = (enumValue) => boardCopies(task.gid).forEach((taskCopy) => {
    const copyField = (taskCopy.custom_fields || []).find((customField) => customField.gid === fieldGid);
    if (copyField) copyField.enum_value = enumValue; else (taskCopy.custom_fields ||= []).push({ gid: fieldGid, name: field.name, enum_value: enumValue });
  });
  field.enum_value = optionGid ? field.enum_options.find((option) => option.gid === optionGid) : null;
  setAll(field.enum_value); render();
  api.asana(`/tasks/${task.gid}`, { method: 'PUT', body: JSON.stringify({ data: { custom_fields: { [fieldGid]: optionGid } } }) })
    .then(() => toast(`${field.name}: ${field.enum_value?.name || 'None'}`))
    .catch((error) => { field.enum_value = before; setAll(before); render(); toast(`Couldn't change it: ${errorText(error)}`); });
}

export async function postComment(text) {
  const gid = state.taskSelection, files = [...state.files];
  text = text.trim();
  if (isJira(gid)) {
    if (!text) throw new Error('Write a comment first');
    const createdComment = await api.jira(`/issue/${encodeURIComponent(gid.slice(5))}/comment?expand=renderedBody`, { method: 'POST', body: JSON.stringify({ body: Sources.toAtlassianDocument(text) }) });
    if (state.taskDetail?.gid === gid) update('taskDetail', (detail) => { detail.comments.push({ ...createdComment, plain: text }); });
    toast('Comment posted to Jira');
    return;
  }
  if (!text && !files.length) throw new Error('Write a comment or attach a file first');
  for (const file of files) await api.upload(gid, { name: file.name, type: file.type, base64: file.base64 });
  if (files.length) { text += `${text ? '\n\n' : ''}📎 Attached: ${files.map((file) => file.name).join(', ')}`; state.files = []; loadAttachments(gid); }
  const response = await api.asana(`/tasks/${gid}/stories?opt_fields=type,text,created_at,created_by.name,is_edited`, {
    method: 'POST', body: JSON.stringify({ data: { text } }),
  });
  if (state.taskDetail?.gid === gid) update('taskDetail', (detail) => { detail.comments.push(response.data); });
  toast('Comment posted to Asana');
}

export async function saveCommentEdit(comment, text) {
  text = text.trim();
  if (!text) throw new Error("A comment can't be empty");
  if (text !== comment.text) {
    await api.asana(`/stories/${comment.gid}`, { method: 'PUT', body: JSON.stringify({ data: { text } }) });
    comment.text = text; comment.is_edited = true;
  }
  render(); toast('Comment updated in Asana');
}

// ---------- task attachments ----------
async function loadAttachments(gid) {
  setKey('attachments', gid, 'loading');
  try { setKey('attachments', gid, await api.attachments(gid)); } catch { setKey('attachments', gid, []); }
  render();
}
export function addFiles(list) {
  for (const file of list) {
    if (file.size > 25 * 1024 * 1024) { toast(`${file.name} is over 25 MB`); continue; }
    const now = new Date(), twoDigits = (number) => String(number).padStart(2, '0');
    const stamp = `${now.getFullYear()}${twoDigits(now.getMonth() + 1)}${twoDigits(now.getDate())}-${twoDigits(now.getHours())}${twoDigits(now.getMinutes())}${twoDigits(now.getSeconds())}`; // local time
    const name = !file.name || /^image\.(png|jpe?g)$/i.test(file.name) ? `screenshot-${stamp}.${(file.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}` : file.name;
    const reader = new FileReader();
    reader.onload = () => {
      const url = reader.result;
      state.files = [...state.files, { name, type: file.type, size: file.size, base64: url.slice(url.indexOf(',') + 1), preview: file.type.startsWith('image/') ? url : '' }];
      render();
    };
    reader.readAsDataURL(file);
  }
}
