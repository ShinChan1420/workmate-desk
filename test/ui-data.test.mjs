// The UI's data layer (ui/lib) run in Node against a fake window.api: account switching, an expired sign-in on
// one account, remote updates that fail, overlapping requests, and the state safety nets in core.js.
import test from 'node:test';
import assert from 'node:assert';
import { register } from 'node:module';

register('./helpers/resolve-js.mjs', import.meta.url);

// the few browser pieces the data layer touches
globalThis.document = { createElement: () => { const box = { value: '' }; Object.defineProperty(box, 'innerHTML', { set(html) { box.value = String(html).replace(/&amp;/g, '&'); } }); return box; } };
globalThis.localStorage = { length: 0, clear() {} };
const calls = [];
const handlers = {};
globalThis.window = { api: new Proxy({}, { get: (_target, method) => (...callArguments) => { calls.push([method, ...callArguments]); return (handlers[method] || (() => Promise.resolve({})))(...callArguments); } }) };

const core = await import('../ui/models/core.js');
const data = await import('../ui/controllers/data.js');
const { state } = core;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const work = { id: 'google:ann@acme.com', provider: 'google', email: 'ann@acme.com' };
const home = { id: 'google:ann@home.net', provider: 'google', email: 'ann@home.net' };
const gmailMessage = (id, subject, at) => ({ id, threadId: `t-${id}`, internalDate: String(at), snippet: 'hi', labelIds: ['INBOX', 'UNREAD'], payload: { headers: [{ name: 'From', value: 'Bo <bo@x.io>' }, { name: 'Subject', value: subject }] } });
const inbox = {
  [work.id]: [gmailMessage('w1', 'Work one', 3000), gmailMessage('w2', 'Work two', 1000)],
  [home.id]: [gmailMessage('h1', 'Home one', 2000)],
};
const expired = new Set();
handlers.mail = async (accountId, url) => {
  if (expired.has(accountId)) throw new Error(`Error invoking remote method 'mail:fetch': Error: ${accountId.split(':')[1]} needs to sign in again`);
  if (url.includes('/messages?')) return { messages: inbox[accountId].map(({ id, threadId }) => ({ id, threadId })) };
  return inbox[accountId].find((message) => url.includes(`/messages/${message.id}?`));
};
handlers.aiCached = async () => ({});

function freshState() {
  Object.assign(state, {
    config: { accounts: [work, home], ai: { connected: false }, asana: { user: { gid: 'me' } } },
    emails: [], mailNext: {}, accountFilter: '', mailMax: 100, mailDays: 14, links: {}, urgencyOverrides: { threads: {}, senders: {} },
    events: [], tasks: [], jira: [], ai: {}, toast: '', completing: new Set(), board: null, boardSource: 'my', taskSelection: null, taskDetail: null,
  });
}

test('mail from every account merges newest first, and the account picker shows one account at a time', async () => {
  freshState();
  await data.loadEmails();
  assert.deepStrictEqual(state.emails.map((email) => email.subject), ['Work one', 'Home one', 'Work two']);
  state.accountFilter = work.id;
  assert.deepStrictEqual(data.inScope().map((email) => email.subject), ['Work one', 'Work two']);
  state.accountFilter = home.id;
  assert.deepStrictEqual(data.inScope().map((email) => email.subject), ['Home one']);
  state.accountFilter = '';
  assert.strictEqual(data.inScope().length, 3);
});

test('an account whose sign-in expired keeps the others working, says so, and comes back after reconnecting', async () => {
  freshState();
  expired.add(home.id);
  await data.loadEmails();
  assert.deepStrictEqual(state.emails.map((email) => email.accountId), [work.id, work.id], 'work mail still loads');
  assert.match(state.toast, /Couldn't load mail from ann@home.net/);
  assert.match(state.accountProblems[home.id].mail, /needs to sign in again/, 'the reason stays on the account, not only in a toast');
  assert.strictEqual(state.mailNext[home.id], '', 'the failed account is retried from the start next time');
  state.toast = '';
  await data.loadEmails();
  assert.strictEqual(state.toast, '', 'the same problem again is not toasted on every refresh');
  expired.delete(home.id);
  await data.loadEmails();
  assert.strictEqual(state.emails.length, 3);
  assert.strictEqual(state.accountProblems[home.id].mail, undefined, 'cleared once it loads');
});

test('a task move the server refuses goes back to its column, with a message', async () => {
  freshState();
  Object.assign(state, { boardSource: '123', board: { source: '123', columns: [{ gid: 's1', name: 'To do', tasks: [{ gid: '9', name: 'Fix login' }] }, { gid: 's2', name: 'Doing', tasks: [] }] } });
  handlers.asana = async () => { throw new Error("Error invoking remote method 'asana:fetch': Error: Forbidden"); };
  await data.moveTask('9', 's2');
  assert.deepStrictEqual(state.board.columns.map((column) => column.tasks.map((task) => task.gid)), [['9'], []]);
  assert.match(state.toast, /Couldn't move it: Forbidden/);
  handlers.asana = async () => ({ data: {} });
  await data.moveTask('9', 's2');
  assert.deepStrictEqual(state.board.columns.map((column) => column.tasks.map((task) => task.gid)), [[], ['9']]);
});

test('moving a card also sets the Status field option named like the column', async () => {
  freshState();
  Object.assign(state, { boardSource: '123', board: { source: '123', columns: [{ gid: 's1', name: 'To do', tasks: [{ gid: '9', name: 'Fix login' }] }, { gid: 's2', name: 'Doing', tasks: [] }] } });
  const written = [];
  handlers.asana = async (path, options) => {
    if (options?.method === 'PUT') written.push(JSON.parse(options.body).data.custom_fields);
    return { data: { custom_fields: [{ gid: 'f1', name: 'Task Status', resource_subtype: 'enum', enum_options: [{ gid: 'o2', name: 'DOING' }] }] } };
  };
  await data.moveTask('9', 's2');
  assert.deepStrictEqual(written, [{ f1: 'o2' }]);
  assert.strictEqual(state.board.columns[1].tasks[0].custom_fields[0].enum_value.name, 'DOING');
  await data.moveTask('9', 's1');
  assert.strictEqual(written.length, 1, 'no option named like the column: the status is left alone');
});

test('the open project board picks up a move made in Asana, without a loading flash', async () => {
  freshState();
  Object.assign(state, { boardSource: '123', board: { source: '123', loading: false, columns: [{ gid: 's1', name: 'To do', tasks: [{ gid: '9', name: 'Fix login' }] }, { gid: 's2', name: 'Doing', tasks: [] }] } });
  const columnGids = () => state.board.columns.map((column) => column.tasks.map((task) => task.gid));
  handlers.asana = async (path) => ({ data: path.includes('/sections') ? [{ gid: 's1', name: 'To do' }, { gid: 's2', name: 'Doing' }]
    : [{ gid: '9', name: 'Fix login', memberships: [{ project: { gid: '123' }, section: { gid: 's2' } }] }] });
  const reading = data.refreshBoard();
  assert.strictEqual(state.board.loading, false, 'the cards stay on screen while it reads');
  await reading;
  assert.deepStrictEqual(columnGids(), [[], ['9']]);
  handlers.asana = async () => { throw new Error('Network down'); };
  await data.refreshBoard();
  assert.deepStrictEqual(columnGids(), [[], ['9']], 'a failed read keeps the board');
});

test('completing a task that fails to save keeps it on the board', async () => {
  freshState();
  state.tasks = [{ gid: '9', name: 'Fix login' }];
  handlers.asana = async () => { throw new Error('Network down'); };
  await data.completeTask('9');
  assert.deepStrictEqual(state.tasks.map((task) => task.gid), ['9']);
  assert.strictEqual(state.completing.has('9'), false);
  assert.match(state.toast, /Couldn't complete it: Network down/);
});

test('when the same task is opened twice, the slower first answer never replaces the newer one', async () => {
  freshState();
  let round = 0;
  handlers.asana = (apiPath) => {
    if (apiPath.includes('/stories')) return Promise.resolve({ data: [], next_page: null });
    if (apiPath.startsWith('/attachments') || apiPath.startsWith('/tasks/9?')) {
      const mine = ++round;
      return new Promise((resolve) => setTimeout(() => resolve({ data: { gid: '9', name: mine === 1 ? 'old copy' : 'new copy' } }), mine === 1 ? 60 : 5));
    }
    return Promise.resolve({ data: [] });
  };
  handlers.everhour = async () => ({});
  const first = data.openTask('9');
  const second = data.openTask('9');
  await Promise.all([first, second]);
  assert.strictEqual(state.taskDetail.task.name, 'new copy');
});

test('state: a top-level change redraws by itself, and many changes in one tick draw once', async () => {
  let draws = 0;
  const stop = core.onRender(() => { draws++; });
  state.view = 'calendar'; state.filter = 'unread'; state.query = 'budget';
  assert.strictEqual(draws, 0, 'not synchronously');
  await tick();
  assert.strictEqual(draws, 1);
  state.view = 'calendar'; // unchanged value: no redraw
  core.render(); // an explicit render still draws at once
  await tick();
  assert.strictEqual(draws, 2);
  stop();
});

test('latest(): only the newest request for a slot may write', () => {
  const first = core.latest('panel');
  const second = core.latest('panel');
  const other = core.latest('another');
  assert.deepStrictEqual([first(), second(), other()], [false, true, true]);
});

test('categories: each email shows in its one category; a rule that says so also shows it in another', async () => {
  freshState();
  Object.assign(state, { query: '', filter: 'all', accountFilter: '' }); // earlier tests leave a search and a filter
  handlers.aiCached = async () => ({});
  await data.loadEmails();
  const Categories = (await import('../ui/models/categories.js')).default;
  const rules = [{ id: 'home', name: 'Home mail', when: [{ field: 'account', op: 'is', value: home.id }], category: 'ad', alsoIn: [] }];
  state.categories = Categories.clean({ ...Categories.DEFAULTS, rules }).setup;
  const inCategory = (categoryId) => { state.category = categoryId; return data.visibleEmails().list.map((email) => email.subject); };
  assert.deepStrictEqual(inCategory('ad'), ['Home one']);
  assert.deepStrictEqual(inCategory('main'), ['Work one', 'Work two'], 'not in Main: it is in Ad');
  assert.deepStrictEqual(inCategory(''), ['Work one', 'Work two'], 'All shows everything but ads');
  state.categories = Categories.clean({ ...Categories.DEFAULTS, rules: [{ ...rules[0], alsoIn: ['main'] }] }).setup;
  assert.deepStrictEqual(inCategory('main'), ['Work one', 'Home one', 'Work two'], 'the rule also shows it in Main');
  state.category = '';
  state.categories = null;
});

test('ads and scams: Ad mail stays out of All, Unread, Urgent and Muted; a scam stays out of every list; unsure is labelled', async () => {
  freshState();
  Object.assign(state, { query: '', filter: 'all', accountFilter: '', category: '', categories: null, ai: {}, aiErrors: {} });
  handlers.aiCached = async () => ({});
  await data.loadEmails();
  const subjects = (filter) => data.visibleEmails(filter).list.map((email) => email.subject);
  const byName = (subject) => state.emails.find((email) => email.subject === subject);
  byName('Home one').labelIds.push('CATEGORY_PROMOTIONS'); // Promotions go to Ad
  const Categories = (await import('../ui/models/categories.js')).default, { suspicionOf } = await import('../ui/controllers/categories.js');
  state.categories = Categories.clean(structuredClone(Categories.DEFAULTS)).setup;
  assert.deepStrictEqual(subjects('all'), ['Work one', 'Work two'], 'the ad is out of All');
  assert.deepStrictEqual(subjects('unread'), ['Work one', 'Work two'], 'and out of Unread');
  state.category = 'ad';
  assert.deepStrictEqual(subjects('all'), ['Home one'], 'it shows when you pick Ad');
  state.category = '';
  state.ai = { [data.aiKey(byName('Work two'))]: { summary: 'Pay now', urgency: 'urgent', suggestions: [], looks_like: 'scam', looks_like_reason: 'Fake bank domain' } };
  assert.deepStrictEqual(subjects('all'), ['Work one'], 'a scam is out of the inbox');
  assert.ok(!data.attentionMail().some((email) => email.subject === 'Work two'), 'and out of Priority');
  state.category = data.HIDDEN_SCAMS;
  assert.deepStrictEqual(subjects('all'), ['Work two'], 'Hidden scams shows it');
  state.category = '';
  state.ai = { [data.aiKey(byName('Work two'))]: { summary: 's', urgency: 'normal', suggestions: [], looks_like: 'maybe_ad', looks_like_reason: 'Product newsletter' } };
  assert.deepStrictEqual(subjects('all'), ['Work one', 'Work two'], 'a suspected ad still shows');
  assert.strictEqual(suspicionOf(byName('Work two')).kind, 'ad');
  Object.assign(state, { category: '', categories: null, ai: {} });
});

test('No AI: opening an Ad email or reading in the background spends no tokens; a read you ask for still happens', async () => {
  freshState();
  Object.assign(state, { query: '', filter: 'all', accountFilter: '', categories: null, ai: {}, aiErrors: {} });
  state.config = { ...state.config, ai: { connected: true, autoTriage: true } };
  handlers.aiCached = async () => ({});
  await data.loadEmails();
  const promo = state.emails.find((email) => email.subject === 'Home one');
  promo.labelIds = [...promo.labelIds, 'CATEGORY_PROMOTIONS']; // Promotions go to Ad, which starts with No AI
  const asked = () => calls.filter(([method]) => method === 'analyze').length;
  const before = asked();
  await data.analyze(promo, false, 'auto');
  data.backgroundAnalyze();
  await tick();
  assert.strictEqual(calls.filter(([method, input]) => method === 'analyze' && input.email.subject === 'Home one').length, 0, 'never read on its own');
  handlers.mail = ((original) => async (accountId, url) => (url.includes('/threads/') ? { messages: [{ id: 'h1', internalDate: '2000', snippet: 'hi', payload: { headers: [], mimeType: 'text/plain', body: { data: 'aGk' } } }] } : original(accountId, url)))(handlers.mail);
  handlers.analyze = async () => ({ summary: 'Sale', urgency: 'low', urgency_reason: 'Ad', action_needed: 'None', suggestions: [], new_task: { suggested: false, name: '' }, category: 'ad', category_reason: 'Promotion' });
  await data.analyze(promo, true); // you clicked "Read with AI anyway"
  assert.ok(asked() > before, 'a read you ask for still happens');
  state.config = { ...state.config, ai: { connected: false } };
});

test('options follow what you connected: no code options without a code host, no task options without tasks', () => {
  state.config = { accounts: [work], asana: { connected: false }, jira: { connected: false }, github: { connected: false }, ai: { connected: false } };
  assert.deepStrictEqual(core.connectedKinds(), { email: true, tasks: false, code: false, calendar: true });
  state.config = { ...state.config, github: { connected: true }, jira: { connected: true } };
  assert.strictEqual(core.hasKind('code') && core.hasKind('tasks'), true);
});

test('Priority: an urgent conversation gets a seat in focus and Upcoming, however long the overdue backlog', async () => {
  freshState();
  state.config.asana.connected = true;
  state.tasks = Array.from({ length: 15 }, (_, index) => ({ gid: `t${index}`, name: `Late ${index}`, due_on: '2020-01-01', completed: false }));
  await data.loadEmails();
  const [urgentMail, highMail] = ['Work one', 'Work two'].map((subject) => state.emails.find((email) => email.subject === subject));
  state.urgencyOverrides = { threads: { [urgentMail.key]: 'urgent', [highMail.key]: 'high' }, senders: {}, tasks: {} };
  data.rescore();
  const { focus, upcoming } = data.focusPlan();
  assert.strictEqual(focus.length, 5);
  assert.deepStrictEqual(focus.filter((item) => item.kind === 'mail').map((item) => item.email.key), [urgentMail.key], 'one seat in focus');
  assert.strictEqual(upcoming[0].email?.key, highMail.key, 'high mail leads Upcoming');
  assert.strictEqual(upcoming.length, 10);
});

test('a task you just completed stays gone when a refresh still lists it', async () => {
  freshState();
  Object.assign(state.config, { jira: { connected: true, site: 'acme.atlassian.net' }, salesforce: {} });
  const issue = (key) => ({ key, fields: { summary: key, status: { name: 'To Do', statusCategory: { key: 'new' } }, project: { key: 'OPS', name: 'Ops' } } });
  handlers.jira = async (path) => (path === '/project' ? [] : { issues: [issue('OPS-1'), issue('OPS-2')], isLast: true });
  globalThis.Notification ??= class {};
  core.markCompleted('jira:OPS-1');
  await data.loadAll();
  assert.deepStrictEqual(state.jira.map((task) => task.gid), ['jira:OPS-2'], 'the lagging search result is dropped');
  core.unmarkCompleted('jira:OPS-1');
  await data.loadAll();
  assert.strictEqual(state.jira.length, 2, 'reopened, it shows again');
});

test('the every-minute issue refresh keeps a just-closed GitHub issue closed and leaves pull requests alone', async () => {
  freshState();
  const code = await import('../ui/controllers/code.js');
  state.config.github = { connected: true, user: { login: 'ann' } };
  const node = (number) => ({ number, title: `Issue ${number}`, url: `https://github.com/acme/app/issues/${number}`, state: 'OPEN', updatedAt: '2026-12-01T00:00:00Z', repository: { nameWithOwner: 'acme/app' } });
  handlers.code = async () => ({ data: { search: { nodes: [node(1), node(2)], pageInfo: { hasNextPage: false } } } });
  const pr = { id: 'github:pr:acme/app#9', host: 'github', kind: 'pr', updated: '2026-12-02T00:00:00Z' };
  core.update('code', (draft) => { draft.items = [pr]; });
  await code.loadIssues();
  assert.deepStrictEqual(state.code.items.map((item) => item.id), [pr.id, 'github:issue:acme/app#1', 'github:issue:acme/app#2']);
  code.setItemStatus('github:issue:acme/app#1', 'Closed', true);
  await code.loadIssues();
  assert.strictEqual(state.code.items.find((item) => item.id === 'github:issue:acme/app#1').status, 'Closed', 'the lagging search does not reopen it');
  assert.deepStrictEqual(core.allTasks().map((task) => task.gid), ['github:issue:acme/app#2']);
  code.setItemStatus('github:issue:acme/app#1', 'Open');
  await code.loadIssues();
  assert.strictEqual(core.allTasks().length, 2, 'set back to Open, it is a task again');
  delete state.config.github;
});
