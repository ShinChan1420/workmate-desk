// Mail categories: one category per email, decided in a fixed order; a second only where a rule (or you) says so;
// the AI proposes and asks, and never decides an overlap.
const test = require('node:test');
const assert = require('assert');
const Categories = require('../ui/models/categories');
const CategoryPrompt = require('../src/main/connector/ai/CategoryPrompt');
const TriagePrompt = require('../src/main/connector/ai/TriagePrompt');

const email = (patch = {}) => ({ key: 'acct|t1', fromAddress: 'news@shop.example.com', subject: 'Big sale', snippet: '50% off', labelIds: ['INBOX'], urgency: { level: 'normal' }, accountId: 'google:me@x.com', ...patch });
const setup = (patch = {}) => Categories.clean({ ...structuredClone(Categories.DEFAULTS), ...patch }).setup;

test('the order: your choice, then the first matching rule, then the AI, then the default', () => {
  const base = setup();
  assert.deepStrictEqual(Categories.place(email(), base, {}), { category: 'main', alsoIn: [], by: { kind: 'default' } });
  assert.strictEqual(Categories.place(email(), base, { ai: { category: 'ad', reason: 'Marketing' } }).by.kind, 'ai');
  const promo = email({ labelIds: ['CATEGORY_PROMOTIONS'], urgency: { level: 'urgent' } });
  assert.strictEqual(Categories.place(promo, base, { ai: { category: 'focus' } }).category, 'ad', 'the first rule wins over a later rule and the AI');
  const chosen = { ...base, choices: { 'acct|t1': { category: 'focus', alsoIn: [] } } };
  assert.deepStrictEqual(Categories.place(promo, chosen, {}).by, { kind: 'you' });
  assert.strictEqual(Categories.place(email(), { ...base, useAi: false }, { ai: { category: 'ad' } }).category, 'main', 'AI off: the default');
  assert.strictEqual(Categories.place(email(), base, { ai: { category: 'gone' } }).category, 'main', 'an AI category that no longer exists is ignored');
});

test('one category per email, unless the rule that placed it also shows it elsewhere', () => {
  const linked = email({ urgency: { level: 'urgent' } });
  const strict = setup();
  const placement = Categories.place(linked, strict, { linked: true });
  assert.deepStrictEqual([placement.category, placement.alsoIn], ['focus', []]);
  assert.ok(Categories.shows(placement, 'focus') && !Categories.shows(placement, 'main') && !Categories.shows(placement, 'ad'));
  const shared = setup({ rules: [{ id: 'r', name: 'Shop mail', when: [{ field: 'domain', op: 'is', value: 'example.com' }], category: 'ad', alsoIn: ['focus', 'ad', 'nope'] }] });
  const both = Categories.place(email(), shared, {});
  assert.deepStrictEqual([both.category, both.alsoIn], ['ad', ['focus']], 'a domain covers its subdomains; alsoIn keeps only other real categories');
});

test('conditions: all must hold; contains / is / not; labels and links', () => {
  const rule = { enabled: true, when: [{ field: 'subject', op: 'contains', value: 'SALE' }, { field: 'label', op: 'not', value: 'IMPORTANT' }] };
  assert.strictEqual(Categories.matches(rule, email()), true);
  assert.strictEqual(Categories.matches(rule, email({ labelIds: ['IMPORTANT'] })), false);
  assert.strictEqual(Categories.matches({ enabled: false, when: rule.when }, email()), false);
  assert.strictEqual(Categories.matches({ when: [{ field: 'linked', op: 'is', value: 'yes' }] }, email(), { linked: true }), true);
});

test('what is saved is checked: bad rules and unknown categories are left out with a reason', () => {
  const { setup: cleaned, problems } = Categories.clean({ categories: [{ name: 'Focus' }, { name: 'Focus' }, { name: '' }], defaultCategory: 'nope',
    rules: [{ name: 'x', category: 'missing', when: [{ field: 'from', op: 'is', value: 'a@b.c' }] }, { name: 'y', category: 'focus', when: [{ field: 'evil', op: 'is', value: '1' }] }] });
  assert.deepStrictEqual(cleaned.categories.map((category) => category.id), ['focus', 'focus-2']);
  assert.strictEqual(cleaned.defaultCategory, 'focus');
  assert.strictEqual(cleaned.rules.length, 0);
  assert.strictEqual(problems.length, 3);
  assert.deepStrictEqual(Categories.clean({ categories: [] }).setup.categories.map((category) => category.id), ['focus', 'main', 'ad'], 'nothing left: back to the defaults');
});

test('the AI proposes and asks: overlaps are questions, and only your "both" shares an email', () => {
  const proposal = CategoryPrompt.tidy({
    categories: [{ id: 'focus', name: 'Focus', description: 'Clients' }, { id: 'reading', name: 'Reading', description: 'Newsletters' }], defaultCategory: 'focus', notes: '',
    rules: [{ name: 'Newsletters', category: 'reading', when: [{ field: 'subject', op: 'contains', value: 'newsletter' }] }, { name: 'Ghost', category: 'invented', when: [{ field: 'from', op: 'is', value: 'x@y.z' }] }],
    questions: [{ rule: 'Newsletters', also: 'focus', question: 'Also in Focus?', why: 'Client newsletters' }, { rule: 'Ghost', also: 'focus', question: '?', why: '' }, { rule: 'Newsletters', also: 'reading', question: 'same', why: '' }],
  });
  assert.deepStrictEqual(proposal.rules.map((rule) => rule.name), ['Newsletters'], 'a rule naming an invented category is dropped');
  assert.deepStrictEqual(proposal.questions.map((question) => [question.id, question.rule, question.also]), [['q1', 'Newsletters', 'focus']]);
  const letter = email({ subject: 'Weekly newsletter' });
  const only = Categories.fromProposal(proposal, { q1: 'only' }).setup;
  assert.deepStrictEqual(Categories.place(letter, only, {}).alsoIn, []);
  const both = Categories.fromProposal(proposal, { q1: 'both' }).setup;
  assert.deepStrictEqual(Categories.place(letter, both, {}).alsoIn, ['focus']);
  const sneaky = Categories.fromProposal({ ...proposal, rules: proposal.rules.map((rule) => ({ ...rule, alsoIn: ['focus'] })) }, {}).setup;
  assert.deepStrictEqual(sneaky.rules[0].alsoIn, [], 'the AI cannot share an email without your answer');
  assert.match(CategoryPrompt.SYSTEM, /do NOT decide: add a question/);
});

test('triage picks only one of your categories, and the prompt lists them', () => {
  const request = TriagePrompt.request({ email: { from: 'a', date: 'd', subject: 's', body: 'b' }, tasks: [], today: 't', categories: [{ id: 'focus', name: 'Focus', description: 'Needs me' }] });
  assert.match(request.prompt, /<categories>[\s\S]*"focus"/);
  const answer = (category) => request.after({ suggestions: [], category, category_reason: 'why' });
  assert.strictEqual(answer('focus').category, 'focus');
  assert.deepStrictEqual([answer('made-up').category, answer('made-up').category_reason], ['', '']);
  assert.strictEqual(TriagePrompt.Analysis.parse({ summary: 's', urgency: 'low', urgency_reason: 'r', action_needed: 'None', suggestions: [], new_task: { suggested: false, name: '' } }).category, '', 'older answers without a category still read');
});

test('No AI categories: mail your rules put there is kept away from the AI; Ad starts that way', () => {
  const base = setup();
  assert.strictEqual(base.categories.find((category) => category.id === 'ad').noAi, true);
  assert.strictEqual(Categories.clean({ categories: [{ id: 'ad', name: 'Ad' }] }).setup.categories[0].noAi, true, 'saved before the switch existed: Ad still skips the AI');
  const promo = email({ labelIds: ['CATEGORY_PROMOTIONS'] });
  assert.strictEqual(Categories.skipsAi(promo, base), true);
  assert.strictEqual(Categories.skipsAi(email(), base), false, 'no rule matched: the AI may read it');
  assert.strictEqual(Categories.skipsAi(promo, base, { ai: { category: 'focus' } }), true, 'decided before any AI read');
  const shared = setup({ rules: [{ id: 'r', name: 'Promos', when: [{ field: 'label', op: 'is', value: 'CATEGORY_PROMOTIONS' }], category: 'ad', alsoIn: ['focus'] }] });
  assert.strictEqual(Categories.skipsAi(promo, shared), false, 'also shown in a category that wants AI');
  const off = setup({ categories: base.categories.map((category) => ({ ...category, noAi: false })) });
  assert.strictEqual(Categories.skipsAi(promo, off), false, 'you turned it off');
});

test('AI reading rules come first; then No AI categories; then your default', () => {
  const rules = [{ name: 'Client mail', action: 'read', when: [{ field: 'domain', op: 'is', value: 'client.com' }] }, { name: 'Robots', action: 'skip', when: [{ field: 'from', op: 'contains', value: 'noreply' }] }];
  const base = setup({ aiRules: rules });
  const promoFromClient = email({ fromAddress: 'deals@client.com', labelIds: ['CATEGORY_PROMOTIONS'] });
  assert.deepStrictEqual(Categories.aiReading(promoFromClient, base), { read: true, why: 'AI reading rule: Client mail', rule: 'client-mail' }, 'a read rule beats a No AI category');
  assert.strictEqual(Categories.aiReading(email({ fromAddress: 'noreply@bank.com' }), base).read, false);
  assert.strictEqual(Categories.aiReading(email({ fromAddress: 'bo@x.io' }), base).read, true, 'default: read');
  assert.strictEqual(Categories.aiReading(email({ fromAddress: 'bo@x.io' }), { ...base, aiDefault: 'skip' }).read, false, 'only what the rules ask for');
  assert.deepStrictEqual(Categories.clean({ ...base, aiRules: [{ action: 'nuke', when: [{ field: 'from', op: 'is', value: 'a@b.c' }] }, { action: 'read', when: [] }] }).setup.aiRules.map((rule) => rule.action), ['read'], 'unknown actions read; empty rules are dropped');
});

test('ads: Ad keeps its ads flag when saved before it existed, and a renamed category can turn it on', () => {
  const old = Categories.clean({ ...structuredClone(Categories.DEFAULTS), categories: [{ id: 'main', name: 'Main' }, { id: 'ad', name: 'Ad' }] }).setup;
  assert.deepStrictEqual(old.categories.map((category) => !!category.ads), [false, true]);
  assert.strictEqual(setup({ categories: [{ id: 'deals', name: 'Deals', ads: true }] }).categories[0].ads, true);
});

test('adSignals: two signs make a suspected ad; one alone (a receipt with an unsubscribe link) does not', () => {
  assert.deepStrictEqual(Categories.adSignals(email({ unsubscribe: true })), ['has an unsubscribe link', 'promotional wording', 'sent from a marketing address']);
  const receipt = email({ fromAddress: 'receipts@bank.example.com', subject: 'Your receipt', snippet: 'Thanks. Unsubscribe from receipts any time', unsubscribe: false });
  assert.deepStrictEqual(Categories.adSignals(receipt), ['mentions unsubscribing']);
  assert.deepStrictEqual(Categories.adSignals(email({ fromAddress: 'priya@work.com', subject: 'Q3 sales report', snippet: 'Numbers attached' })), [], '"sales" in a work email is no sign');
});

test('triage: an older reading without looks_like still parses, as normal', () => {
  const parsed = TriagePrompt.Analysis.parse({ summary: 's', urgency: 'normal', urgency_reason: 'r', action_needed: 'None', suggestions: [], new_task: { suggested: false, name: '' } });
  assert.deepStrictEqual([parsed.looks_like, parsed.looks_like_reason], ['normal', '']);
  assert.match(TriagePrompt.SYSTEM, /looks_like/);
});

test('urgency rules: the first match sets the level, and they cannot ask about urgency', () => {
  const { setup, problems } = Categories.clean({ ...Categories.DEFAULTS, urgencyRules: [
    { when: [{ field: 'urgency', op: 'is', value: 'high' }], level: 'normal' },
    { name: 'Merged', when: [{ field: 'text', op: 'contains', value: 'merged' }], level: 'normal' },
    { name: 'Client', when: [{ field: 'domain', op: 'is', value: 'client.com' }], level: 'urgent' },
    { when: [{ field: 'subject', op: 'contains', value: 'x' }], level: 'loud' },
  ] });
  assert.strictEqual(setup.urgencyRules.length, 2);
  assert.strictEqual(problems.length, 2);
  const mail = { fromAddress: 'a@client.com', subject: 'PR merged', snippet: '', labelIds: [] };
  assert.deepStrictEqual(Categories.urgencyRule(mail, setup), { level: 'normal', name: 'Merged' });
  assert.strictEqual(Categories.urgencyRule({ ...mail, subject: 'Outage' }, setup).level, 'urgent');
  assert.strictEqual(Categories.urgencyRule({ ...mail, fromAddress: 'a@other.com', subject: 'Hi' }, setup), null);
});
