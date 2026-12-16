// Urgency rules (setup.urgencyRules, top to bottom, first match) set an email's urgency in place of the automatic
// score; what you chose for one email or one sender still wins (urgency.js applyOverride).
// Mail categories: every email lands in exactly one category, decided in this order, first answer wins:
//   1. your choice for that conversation ("just this email")
//   2. the first rule, top to bottom, that matches it
//   3. what the AI said when it read the email (only a category that still exists)
//   4. the default category
// Which mail the AI reads and summarises on its own (a read you ask for always happens), first answer wins:
//   1. your AI reading rules, top to bottom: "read and summarise" or "don't read" mail that matches
//   2. the category it lands in: a category marked No AI (Ad, to start) is never read, so no tokens go on it
//   3. your default for everything else: read it, or read nothing else
// An email shows in another category too only when the rule (or your choice) that placed it says so (alsoIn).
// A category marked ads (Ad, to start) stays out of the inbox's All, Unread, Urgent and Muted: its mail shows only
// when you pick that category. Mail elsewhere that looks like marketing (adSignals, or the AI's maybe_ad) is shown
// with a "Suspected ad" label so you decide; mail the AI reads as a scam is kept out of every list.
// Pure functions, shared like sources.js: the window places mail with them and the main process checks what is
// saved with them (clean) and builds a setup from an AI proposal you answered (fromProposal).
(function (root) {
  const MAX_CATEGORIES = 12, MAX_RULES = 50, MAX_CONDITIONS = 6, MAX_CHOICES = 500;
  const FIELDS = {
    from: 'Sender address', domain: 'Sender domain', subject: 'Subject', text: 'Subject or preview',
    label: 'Mailbox label', urgency: 'Urgency', account: 'Account', linked: 'Linked to a task',
  };
  const OPS = { contains: 'contains', is: 'is', not: 'is not' };
  const LABELS = { CATEGORY_PROMOTIONS: 'Promotions (Gmail) or Other (Outlook)', CATEGORY_SOCIAL: 'Social', CATEGORY_UPDATES: 'Updates', CATEGORY_FORUMS: 'Forums', IMPORTANT: 'Important', STARRED: 'Starred or flagged' };
  const URGENCY = ['urgent', 'high', 'medium', 'normal'];

  const DEFAULTS = {
    categories: [
      { id: 'focus', name: 'Focus', description: 'Needs me: urgent or important mail, and mail about my tasks' },
      { id: 'main', name: 'Main', description: 'Everything else worth reading' },
      { id: 'ad', name: 'Ad', description: 'Promotions, marketing and newsletters', noAi: true, ads: true },
    ],
    defaultCategory: 'main',
    useAi: true,
    rules: [
      { id: 'promotions-to-ad', name: 'Promotions go to Ad', enabled: true, when: [{ field: 'label', op: 'is', value: 'CATEGORY_PROMOTIONS' }], category: 'ad', alsoIn: [] },
      { id: 'linked-to-focus', name: 'Mail about my tasks goes to Focus', enabled: true, when: [{ field: 'linked', op: 'is', value: 'yes' }], category: 'focus', alsoIn: [] },
      { id: 'urgent-to-focus', name: 'Urgent mail goes to Focus', enabled: true, when: [{ field: 'urgency', op: 'is', value: 'urgent' }], category: 'focus', alsoIn: [] },
      { id: 'high-to-focus', name: 'High-priority mail goes to Focus', enabled: true, when: [{ field: 'urgency', op: 'is', value: 'high' }], category: 'focus', alsoIn: [] },
    ],
    choices: {}, // threadKey -> { category, alsoIn }: what you chose for one conversation
    aiRules: [], // [{ id, name, enabled, when, action: 'read' | 'skip' }]
    urgencyRules: [], // [{ id, name, enabled, when, level: one of URGENCY }]
    aiDefault: 'read', // mail no AI reading rule matches, outside No AI categories: 'read' or 'skip'
  };

  const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const slug = (name) => text(name, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category';
  const domainOf = (address) => String(address || '').toLowerCase().split('@')[1] || '';

  // what a condition looks at, for one email; facts: { linked: boolean }
  function valueOf(field, email, facts) {
    switch (field) {
      case 'from': return String(email.fromAddress || '').toLowerCase();
      case 'domain': return domainOf(email.fromAddress);
      case 'subject': return String(email.subject || '').toLowerCase();
      case 'text': return `${email.subject || ''} ${email.snippet || ''}`.toLowerCase();
      case 'label': return email.labelIds || [];
      case 'urgency': return email.urgency?.level || 'normal';
      case 'account': return String(email.accountId || '').toLowerCase();
      case 'linked': return facts.linked ? 'yes' : 'no';
      default: return '';
    }
  }
  function matchesCondition(condition, email, facts) {
    const actual = valueOf(condition.field, email, facts), wanted = String(condition.value || '').toLowerCase();
    if (Array.isArray(actual)) { // labels
      const has = actual.some((label) => label.toLowerCase() === wanted);
      return condition.op === 'not' ? !has : has;
    }
    if (condition.op === 'contains') return !!wanted && actual.includes(wanted);
    if (condition.op === 'not') return actual !== wanted;
    if (condition.field === 'domain') return actual === wanted || actual.endsWith(`.${wanted}`); // a domain covers its subdomains
    return actual === wanted;
  }
  const matches = (rule, email, facts = {}) => rule.enabled !== false && rule.when.length > 0 && rule.when.every((condition) => matchesCondition(condition, email, facts));

  // where one email goes: { category, alsoIn, by: { kind: 'you' | 'rule' | 'ai' | 'default', rule?, reason? } }
  // facts: { linked, threadKey, ai: { category, reason } }
  function place(email, setup, facts = {}) {
    const known = new Set(setup.categories.map((category) => category.id));
    const others = (category, list) => [...new Set((list || []).filter((id) => known.has(id) && id !== category))];
    const choice = setup.choices?.[facts.threadKey || email.key];
    if (choice && known.has(choice.category)) return { category: choice.category, alsoIn: others(choice.category, choice.alsoIn), by: { kind: 'you' } };
    for (const rule of setup.rules) {
      if (known.has(rule.category) && matches(rule, email, facts)) return { category: rule.category, alsoIn: others(rule.category, rule.alsoIn), by: { kind: 'rule', rule: rule.id, name: rule.name } };
    }
    if (setup.useAi && facts.ai?.category && known.has(facts.ai.category)) return { category: facts.ai.category, alsoIn: [], by: { kind: 'ai', reason: facts.ai.reason || '' } };
    const fallback = known.has(setup.defaultCategory) ? setup.defaultCategory : setup.categories[0]?.id;
    return { category: fallback, alsoIn: [], by: { kind: 'default' } };
  }
  const shows = (placement, categoryId) => placement.category === categoryId || placement.alsoIn.includes(categoryId);
  // Does the AI read this email on its own? -> { read, why }. Decided before any AI read, so it costs nothing.
  function aiReading(email, setup, facts = {}) {
    for (const rule of setup.aiRules || []) {
      if (matches(rule, email, facts)) return { read: rule.action === 'read', why: `AI reading rule: ${rule.name}`, rule: rule.id };
    }
    const placement = place(email, setup, { ...facts, ai: null });
    const noAi = new Set(setup.categories.filter((category) => category.noAi).map((category) => category.id));
    if (noAi.has(placement.category) && placement.alsoIn.every((id) => noAi.has(id))) {
      return { read: false, why: `the AI is off for ${setup.categories.find((category) => category.id === placement.category)?.name || placement.category} mail` };
    }
    return setup.aiDefault === 'skip' ? { read: false, why: 'no AI reading rule asks for it' } : { read: true, why: 'the AI reads mail by default' };
  }
  const skipsAi = (email, setup, facts = {}) => !aiReading(email, setup, facts).read;

  // the urgency your rules give one email -> { level, name }, or null when none matches
  function urgencyRule(email, setup, facts = {}) {
    const rule = (setup.urgencyRules || []).find((candidate) => matches(candidate, email, facts));
    return rule ? { level: rule.level, name: rule.name } : null;
  }

  // Signs, without the AI, that an email is marketing: -> [reason]. One sign alone is common in real mail (a receipt
  // has an unsubscribe link, a work email says "deal"), so two or more make it a suspected ad.
  const PROMO_WORDS = /\b(\d{1,2}% off|sale|deals?|discount|cashback|coupon|promo code|free shipping|limited time|shop now|black friday|cyber monday|exclusive offer)\b/i;
  const PROMO_SENDER = /^(news|newsletters?|marketing|promo|promotions?|offers?|deals?|sales|shop|store|hello|info)([._+-]|@)/i;
  const UNSUBSCRIBE_TEXT = /unsubscribe|no longer wish to receive|manage (your )?(email )?preferences|view (this|it) in (your|a) browser/i;
  function adSignals(email) {
    const words = `${email.subject || ''} ${email.snippet || ''}`;
    return [
      email.unsubscribe && 'has an unsubscribe link',
      UNSUBSCRIBE_TEXT.test(words) && !email.unsubscribe && 'mentions unsubscribing',
      PROMO_WORDS.test(words) && 'promotional wording',
      PROMO_SENDER.test(String(email.fromAddress || '')) && 'sent from a marketing address',
      (email.labelIds || []).includes('CATEGORY_PROMOTIONS') && 'your mailbox files it under Promotions',
    ].filter(Boolean);
  }

  // a setup as saved, checked: anything wrong is listed in problems and left out; ids stay stable
  function clean(raw) {
    const problems = [];
    const seen = new Set();
    const categories = (Array.isArray(raw?.categories) ? raw.categories : []).slice(0, MAX_CATEGORIES).map((category) => {
      const name = text(category?.name, 40);
      if (!name) { problems.push('A category needs a name'); return null; }
      let id = slug(category.id || name);
      while (seen.has(id)) id = `${id}-2`;
      seen.add(id);
      return { id, name, description: text(category.description, 300), noAi: category.noAi ?? id === 'ad', ads: category.ads ?? id === 'ad' }; // saved before noAi and ads: Ad keeps both
    }).filter(Boolean);
    if (!categories.length) { problems.push('Keep at least one category'); return { setup: structuredClone(DEFAULTS), problems }; }
    const known = new Set(categories.map((category) => category.id));
    const defaultCategory = known.has(raw.defaultCategory) ? raw.defaultCategory : categories[0].id;
    const conditionsOf = (rule, where) => {
      const when = (Array.isArray(rule.when) ? rule.when : []).slice(0, MAX_CONDITIONS).map((condition) => {
        const field = FIELDS[condition?.field] ? condition.field : null, op = OPS[condition?.op] ? condition.op : 'contains', value = text(condition?.value, 200);
        if (!field || !value) return null;
        return { field, op, value };
      }).filter(Boolean);
      if (!when.length) problems.push(`${where}: add at least one condition`);
      return when;
    };
    const named = (rule, when) => text(rule.name, 80) || `${FIELDS[when[0].field]} ${OPS[when[0].op]} ${when[0].value}`;
    const uniqueId = (ids, rule, fallback) => { let id = slug(rule.id || rule.name || fallback); while (ids.has(id)) id = `${id}-2`; ids.add(id); return id; };
    const ruleIds = new Set();
    const rules = (Array.isArray(raw.rules) ? raw.rules : []).slice(0, MAX_RULES).map((rule, index) => {
      const where = `Rule ${index + 1}`;
      if (!known.has(rule?.category)) { problems.push(`${where}: choose a category that exists`); return null; }
      const when = conditionsOf(rule, where);
      if (!when.length) return null;
      const alsoIn = [...new Set((Array.isArray(rule.alsoIn) ? rule.alsoIn : []).filter((other) => known.has(other) && other !== rule.category))];
      return { id: uniqueId(ruleIds, rule, `rule-${index + 1}`), name: named(rule, when), enabled: rule.enabled !== false, when, category: rule.category, alsoIn };
    }).filter(Boolean);
    const aiRuleIds = new Set();
    const aiRules = (Array.isArray(raw.aiRules) ? raw.aiRules : []).slice(0, MAX_RULES).map((rule, index) => {
      const when = rule ? conditionsOf(rule, `AI reading rule ${index + 1}`) : [];
      if (!when.length) return null;
      return { id: uniqueId(aiRuleIds, rule, `ai-rule-${index + 1}`), name: named(rule, when), enabled: rule.enabled !== false, when, action: rule.action === 'skip' ? 'skip' : 'read' };
    }).filter(Boolean);
    const urgencyRuleIds = new Set();
    const urgencyRules = (Array.isArray(raw.urgencyRules) ? raw.urgencyRules : []).slice(0, MAX_RULES).map((rule, index) => {
      const where = `Urgency rule ${index + 1}`;
      if (!URGENCY.includes(rule?.level)) { problems.push(`${where}: choose an urgency`); return null; }
      // a rule that sets urgency can't also ask what the urgency is
      const when = conditionsOf({ when: (Array.isArray(rule.when) ? rule.when : []).filter((condition) => condition?.field !== 'urgency') }, where);
      if (!when.length) return null;
      return { id: uniqueId(urgencyRuleIds, rule, `urgency-rule-${index + 1}`), name: named(rule, when), enabled: rule.enabled !== false, when, level: rule.level };
    }).filter(Boolean);
    const choices = Object.fromEntries(Object.entries(raw.choices || {}).slice(-MAX_CHOICES).filter(([, choice]) => known.has(choice?.category))
      .map(([threadKey, choice]) => [String(threadKey).slice(0, 300), { category: choice.category, alsoIn: (choice.alsoIn || []).filter((other) => known.has(other) && other !== choice.category) }]));
    return { setup: { categories, defaultCategory, useAi: raw.useAi !== false, rules, choices, aiRules, urgencyRules, aiDefault: raw.aiDefault === 'skip' ? 'skip' : 'read' }, problems };
  }

  // An AI proposal plus your answers to its questions -> a setup to save. Every email stays in one category unless
  // you answered "in both" to a question about it; the AI never decides that for you.
  // proposal: { categories, defaultCategory, rules: [{ name, category, when, alsoIn? }], questions: [{ id, rule, also }] }
  // answers: { questionId: 'only' | 'both' }
  function fromProposal(proposal, answers = {}, current = DEFAULTS) {
    const rules = (proposal.rules || []).map((rule) => {
      const asked = (proposal.questions || []).filter((question) => question.rule === rule.name && answers[question.id] === 'both');
      return { ...rule, alsoIn: asked.map((question) => question.also) }; // anything the AI put in alsoIn itself is ignored
    });
    return clean({ categories: proposal.categories, defaultCategory: proposal.defaultCategory, useAi: current.useAi !== false, rules, choices: current.choices || {}, aiRules: current.aiRules || [], urgencyRules: current.urgencyRules || [], aiDefault: current.aiDefault });
  }

  // a rule from your choice on one email: always put mail from this sender (or domain) in a category
  const senderRule = (email, category, { whole = false } = {}) => {
    const value = whole ? domainOf(email.fromAddress) : String(email.fromAddress || '').toLowerCase();
    return { id: slug(`${whole ? 'domain' : 'from'}-${value}`), name: `Mail from ${value}`, enabled: true, when: [{ field: whole ? 'domain' : 'from', op: 'is', value }], category, alsoIn: [] };
  };

  const api = { DEFAULTS, FIELDS, OPS, LABELS, URGENCY, MAX_CATEGORIES, MAX_RULES, place, shows, skipsAi, aiReading, urgencyRule, adSignals, matches, clean, fromProposal, senderRule, domainOf, slug };
  if (typeof module !== 'undefined') module.exports = api; else root.Categories = api;
})(this);
