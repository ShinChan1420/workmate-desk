// Pure scoring helpers, shared by the renderer (window.Urgency) and the node test.
(function (root) {
  const DAY = 86400000;
  const STOP = new Set('the and for with from that this your you are was have has will re fwd fw about into please thanks regarding update meeting today'.split(' '));
  const KEYWORDS = /\b(urgent|asap|immediately|critical|action required|deadline|eod|end of day|overdue|outage|down|escalat\w*|blocker|blocking|time[- ]sensitive)\b/i;

  const tokens = (text) => new Set((text || '').toLowerCase().replace(/^(\s*(re|fwd?|fw)\s*:\s*)+/i, '')
    .split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !STOP.has(word)));

  const isAsanaNotification = (from) => /@([\w-]+\.)*asana\.com\b/i.test(from || '');
  // automated tool mail that should never sit in the inbox: Asana and Everhour notifications
  const isNotification = (from) => /@([\w-]+\.)*(asana|everhour)\.com\b/i.test(from || '');

  const dueDate = (task) => (task.due_at ? new Date(task.due_at) : task.due_on ? new Date(task.due_on + 'T23:59:59') : null);
  const daysUntil = (task, now) => { const due = dueDate(task); return due ? Math.floor((due - now) / DAY) : null; };

  // points for the nearest due date among an email's linked tasks (days from today; negative = overdue)
  function duePoints(days) {
    switch (true) {
      case days < 0: return [4, 'Related task overdue'];
      case days === 0: return [4, 'Related task due today'];
      case days === 1: return [3, 'Related task due tomorrow'];
      case days <= 3: return [2, `Related task due in ${days} days`];
      default: return [0, null];
    }
  }

  // Cheap local guess at related tasks, used before / without the AI agent.
  function matchTasks(email, tasks) {
    const subj = (email.subject || '').toLowerCase();
    const emailTokens = tokens(email.subject + ' ' + (email.snippet || ''));
    return tasks.filter((task) => {
      if (task.key && new RegExp(`\\b${task.key}\\b`, 'i').test(`${email.subject} ${email.snippet || ''}`)) return true; // Jira key, e.g. OPS-12
      const name = (task.name || '').toLowerCase();
      if (name.includes(' ') && name.length >= 8 && subj.includes(name)) return true;
      let shared = 0;
      for (const word of tokens(task.name)) if (emailTokens.has(word)) shared++;
      return shared >= 2;
    });
  }

  // ctx: { linkedTasks, meetingSoonWith:Set<email>, ai:{urgency}, now }
  function scoreEmail(email, context = {}) {
    const now = context.now || new Date();
    const labels = email.labelIds || [];
    const reasons = [];
    let score = 0;
    const addPoints = (points, reason) => { score += points; if (reason) reasons.push(reason); };

    if (isNotification(email.from)) addPoints(-2, null);
    if (labels.includes('IMPORTANT')) addPoints(2, 'Marked important');
    if (labels.includes('STARRED')) addPoints(2, 'Starred');
    if (labels.includes('UNREAD')) addPoints(1, null);
    if (labels.some((label) => /CATEGORY_(PROMOTIONS|SOCIAL|FORUMS)/.test(label)) || /no-?reply/i.test(email.from)) addPoints(-3, null);
    if (KEYWORDS.test(email.subject)) addPoints(3, 'Urgent wording');
    else if (KEYWORDS.test(email.snippet)) addPoints(1, 'Urgent wording');

    let soonest = null;
    for (const task of context.linkedTasks || []) {
      const daysUntilDue = daysUntil(task, now);
      if (daysUntilDue !== null && (soonest === null || daysUntilDue < soonest)) soonest = daysUntilDue;
    }
    if (soonest !== null) { const [points, reason] = duePoints(soonest); if (points) addPoints(points, reason); }

    const senderAddress = ((email.from || '').match(/<([^>]+)>/) || [, email.from])[1]?.toLowerCase();
    if (senderAddress && context.meetingSoonWith?.has(senderAddress)) addPoints(1, 'Meeting with sender soon');

    const aiUrgency = context.ai?.urgency;
    if (aiUrgency === 'urgent') addPoints(3, 'AI: urgent');
    else if (aiUrgency === 'high') addPoints(1, 'AI: high priority');
    else if (aiUrgency === 'low') addPoints(-2, null);

    const level = score >= 5 ? 'urgent' : score >= 3 ? 'high' : 'normal';
    return { score, level, reasons };
  }

  // the tracker's own priority field (Asana tasks have none)
  const HIGH_PRIORITY = /highest|high|critical|blocker/i;
  const TRACKER = { jira: 'Jira', github: 'GitHub', azure: 'Azure DevOps' };

  // Noise filter: keep tasks that need attention now, hide the rest. A manual level always wins.
  function taskSignal(task, linkedGids, now = new Date(), manual = '') {
    switch (manual) {
      case 'urgent': return { signal: true, why: 'Urgent, set by you', rank: -2 };
      case 'high': return { signal: true, why: 'High, set by you', rank: -1 };
      case 'medium': return { signal: true, why: 'Medium, set by you', rank: 2 };
      case 'normal': return { signal: false, why: 'Normal, set by you', rank: 9 };
      default: break; // automatic: decided below
    }
    const daysUntilDue = daysUntil(task, now);
    if (daysUntilDue !== null && daysUntilDue < 0) return { signal: true, why: 'Overdue', rank: 0 };
    if (daysUntilDue !== null && daysUntilDue <= 1) return { signal: true, why: daysUntilDue === 0 ? 'Due today' : 'Due tomorrow', rank: 1 };
    if (linkedGids.has(task.gid)) return { signal: true, why: 'Linked to email', rank: 2 };
    if (HIGH_PRIORITY.test(task.priority || '')) return { signal: true, why: `${task.priority} priority in ${TRACKER[task.source] || 'Jira'}`, rank: 2 };
    if (daysUntilDue !== null && daysUntilDue <= 7) return { signal: true, why: `Due in ${daysUntilDue} days`, rank: 3 };
    if (task.modified_at && now - new Date(task.modified_at) < 2 * DAY) return { signal: true, why: 'Recently active', rank: 4 };
    return { signal: false, why: daysUntilDue === null ? 'No due date' : `Due in ${daysUntilDue} days`, rank: 9 };
  }

  // Manual choice always wins: one email beats a sender choice, both beat your urgency rules ({ level, name }), and
  // all three beat the automatic score.
  const MANUAL_SCORE = { urgent: 100, high: 50, medium: 20, normal: -100 };
  function applyOverride(automaticScore, threadLevel, senderLevel, rule = null) {
    const level = threadLevel || senderLevel;
    if (!level && rule) return { level: rule.level, score: MANUAL_SCORE[rule.level], reasons: [`Rule: ${rule.name}`], manual: '', auto: automaticScore };
    if (!level) return { ...automaticScore, manual: '' };
    return { level, score: MANUAL_SCORE[level], reasons: [threadLevel ? 'Set by you' : 'Your rule for this sender'], manual: threadLevel ? 'thread' : 'sender', auto: automaticScore };
  }

  // a task worth a look although nothing is due: your pull request merged while it stays open, or it sits in progress
  // with no recent change and nothing in code
  const QUIET_DAYS = 5, IN_PROGRESS = /\b(in progress|doing|active|working)\b/i; // by name: Jira's in-progress category also holds Blocked and Waiting
  function nudge(task, { merged = false, hasCode = false, now = new Date() } = {}) {
    if (task.completed) return '';
    if (merged) return 'Its pull request merged: done?';
    const quiet = Math.floor((now - Date.parse(task.modified_at)) / DAY);
    const inProgress = IN_PROGRESS.test(task.status || task.assignee_section?.name || '');
    return inProgress && quiet >= QUIET_DAYS && !hasCode ? `In progress, quiet for ${quiet} days, no branch or pull request: still on it?` : '';
  }

  const api = { nudge, tokens, matchTasks, scoreEmail, taskSignal, isAsanaNotification, isNotification, dueDate, daysUntil, applyOverride, HIGH_PRIORITY };
  if (typeof module !== 'undefined') module.exports = api; else root.Urgency = api;
})(this);
