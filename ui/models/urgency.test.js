const assert = require('assert');
const Urgency = require('./urgency');

const now = new Date('2026-11-10T09:00:00');
const task = (gid, name, due_on, modified_at) => ({ gid, name, due_on, modified_at });

// keyword + important + linked task due today => urgent
let result = Urgency.scoreEmail(
  { from: 'Ann <ann@acme.com>', subject: 'URGENT: invoice approval', snippet: '', labelIds: ['IMPORTANT', 'UNREAD'] },
  { linkedTasks: [task('1', 'Approve invoice', '2026-11-10')], now });
assert.strictEqual(result.level, 'urgent');
assert.ok(result.reasons.includes('Related task due today'));

// promo newsletter stays normal even with urgent wording in the snippet
result = Urgency.scoreEmail({ from: 'noreply@shop.com', subject: 'Sale', snippet: 'act immediately', labelIds: ['CATEGORY_PROMOTIONS'] }, { now });
assert.strictEqual(result.level, 'normal');

// AI urgency feeds the score; meeting with sender adds context
result = Urgency.scoreEmail({ from: 'Bo <bo@x.io>', subject: 'Contract', snippet: '', labelIds: ['UNREAD'] },
  { ai: { urgency: 'urgent' }, meetingSoonWith: new Set(['bo@x.io']), now });
assert.strictEqual(result.level, 'urgent');

// asana notification detection
assert.ok(Urgency.isAsanaNotification('Asana <no-reply@mail.asana.com>'));
assert.ok(!Urgency.isAsanaNotification('bob@notasana.co'));
assert.ok(Urgency.isNotification('Everhour <noreply@everhour.com>'));
assert.ok(Urgency.isNotification('Asana <no-reply@mail.asana.com>'));
assert.ok(!Urgency.isNotification('Ann <ann@acme.com>'));

// local matching: task name in subject, or 2+ shared words, but not 1 shared word
const tasks = [task('a', 'Q4 budget review', null), task('b', 'Website redesign homepage', null), task('c', 'Budget', null)];
const matchedGids = Urgency.matchTasks({ subject: 'Re: Q4 budget review notes', snippet: 'homepage looks good' }, tasks).map((matchedTask) => matchedTask.gid);
assert.deepStrictEqual(matchedGids, ['a']);

// noise filter
const linked = new Set(['x']);
assert.strictEqual(Urgency.taskSignal(task('o', 'old', '2026-11-01'), linked, now).why, 'Overdue');
assert.strictEqual(Urgency.taskSignal(task('x', 'l', null), linked, now).signal, true);
assert.strictEqual(Urgency.taskSignal(task('n', 'n', null, '2026-10-01'), linked, now).signal, false);
assert.strictEqual(Urgency.taskSignal(task('f', 'f', '2026-12-30'), linked, now).signal, false);
// Jira's own high priority counts; a manual level beats everything, Normal hides even an overdue task
assert.strictEqual(Urgency.taskSignal({ ...task('j', 'j', null), priority: 'Highest' }, linked, now).rank, 2);
assert.strictEqual(Urgency.taskSignal({ ...task('j', 'j', null), priority: 'Medium' }, linked, now).signal, false);
assert.strictEqual(Urgency.taskSignal(task('f', 'f', '2026-12-30'), linked, now, 'urgent').rank, -2);
assert.strictEqual(Urgency.taskSignal(task('o', 'old', '2026-11-01'), linked, now, 'normal').signal, false);

// manual override: email beats sender rule beats auto; no override keeps auto
const auto = { level: 'urgent', score: 7, reasons: ['Starred'] };
assert.strictEqual(Urgency.applyOverride(auto, 'normal', 'urgent').level, 'normal');
assert.strictEqual(Urgency.applyOverride(auto, '', 'medium').score, 20);
assert.deepStrictEqual(Urgency.taskSignal(task('o', 'old', '2026-11-01'), linked, now, 'medium'), { signal: true, why: 'Medium, set by you', rank: 2 });
assert.strictEqual(Urgency.applyOverride(auto, '', 'high').manual, 'sender');
assert.strictEqual(Urgency.applyOverride(auto, '', '').level, 'urgent');
const merged = { level: 'normal', name: 'Merge notices' };
assert.deepStrictEqual([Urgency.applyOverride(auto, '', '', merged).level, Urgency.applyOverride(auto, '', '', merged).reasons], ['normal', ['Rule: Merge notices']]);
assert.strictEqual(Urgency.applyOverride(auto, '', 'high', merged).level, 'high', 'a choice for the sender beats a rule');

// nudges: merged work first, then quiet in-progress work with nothing in code
const nudgeNow = new Date('2026-12-08T09:00:00Z');
assert.strictEqual(Urgency.nudge({ status: 'To do' }, { merged: true, now: nudgeNow }), 'Its pull request merged: done?');
assert.match(Urgency.nudge({ status: 'In Progress', statusCat: 'indeterminate', modified_at: '2026-12-01T09:00:00Z' }, { now: nudgeNow }), /quiet for 7 days/);
assert.strictEqual(Urgency.nudge({ status: 'Blocked', statusCat: 'indeterminate', modified_at: '2026-12-01T09:00:00Z' }, { now: nudgeNow }), '');
assert.strictEqual(Urgency.nudge({ status: 'Inactive', modified_at: '2026-12-01T09:00:00Z' }, { now: nudgeNow }), '');
assert.strictEqual(Urgency.nudge({ assignee_section: { name: 'Doing' }, modified_at: '2026-12-01T09:00:00Z' }, { hasCode: true, now: nudgeNow }), '');
assert.strictEqual(Urgency.nudge({ status: 'Active', modified_at: '2026-12-06T09:00:00Z' }, { now: nudgeNow }), '');
assert.strictEqual(Urgency.nudge({ status: 'To do', modified_at: '2026-11-01T09:00:00Z' }, { now: nudgeNow }), '');
assert.strictEqual(Urgency.nudge({ completed: true }, { merged: true, now: nudgeNow }), '');

console.log('urgency tests passed');
