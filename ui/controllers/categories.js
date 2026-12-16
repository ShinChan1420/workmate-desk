// Mail categories in the window: where each email goes (models/categories.js decides), your choices on one email,
// saving categories and rules, and the AI's proposal with its questions. Nothing the AI proposes is saved until you
// answer its questions and apply it.
import Categories from '../models/categories';
import { rescore } from './triage';
import { state, api, render, store, toast, errorText, aiKey } from '../models/core';

export const categorySetup = () => state.categories || Categories.DEFAULTS;
export const categoryName = (id) => categorySetup().categories.find((category) => category.id === id)?.name || id;

// placements are worked out once per email until categories, AI reads or links change
let placed = new WeakMap(), placedFrom = [];
export function placementOf(email) {
  const from = [state.categories, state.ai, state.links, state.urgencyOverrides]; // categories can depend on urgency
  if (from.some((value, index) => value !== placedFrom[index])) { placed = new WeakMap(); placedFrom = from; }
  if (!placed.has(email)) {
    const read = state.ai[aiKey(email)];
    placed.set(email, Categories.place(email, categorySetup(), { threadKey: email.key, linked: (state.links[email.key] || []).length > 0, ai: read?.category ? { category: read.category, reason: read.category_reason } : null }));
  }
  return placed.get(email);
}
export const inCategory = (email, categoryId) => Categories.shows(placementOf(email), categoryId);
// mail your rules put in a category kept away from the AI (Ad, to start): never read by the AI on its own
export const aiReadingOf = (email) => Categories.aiReading(email, categorySetup(), { threadKey: email.key, linked: (state.links[email.key] || []).length > 0 });
export const aiSkipped = (email) => !aiReadingOf(email).read;
// The AI's reading of an email as the app uses it (summary, urgency, related tasks). Mail kept away from the AI has
// none, even when an older reading was saved before (an earlier version, or a rule you changed), unless you asked
// for it on that email.
export const aiReadOf = (email) => { const read = state.ai[aiKey(email)]; return read && (!aiSkipped(email) || (state.aiAsked || []).includes(aiKey(email))) ? read : null; };
export const savedReadOf = (email) => state.ai[aiKey(email)] || null;
export const askForRead = (email) => { if (!(state.aiAsked || []).includes(aiKey(email))) state.aiAsked = [...(state.aiAsked || []), aiKey(email)]; };
export const noAiCategories = () => categorySetup().categories.filter((category) => category.noAi);

// ---------- ads and scams ----------
const adsIds = () => new Set(categorySetup().categories.filter((category) => category.ads).map((category) => category.id));
export const adsCategory = () => categorySetup().categories.find((category) => category.ads) || null;
// mail that shows only in ads categories: kept out of the inbox's All, Unread, Urgent and Muted
export function adsOnly(email) {
  const ads = adsIds(), placement = placementOf(email);
  return ads.has(placement.category) && placement.alsoIn.every((id) => ads.has(id));
}
// emails you said aren't a scam, kept on this computer
export const notScam = (email) => (store.get('notScam') || []).includes(email.key);
export function markNotScam(email) { store.set('notScam', [...(store.get('notScam') || []).filter((key) => key !== email.key), email.key].slice(-500)); render(); }
// What the app suspects about an email -> { kind: 'scam' | 'possible_scam' | 'ad' | null, reason }
//   scam: the AI read it as one; it's kept out of every list (Hidden scams in the Category menu shows them)
//   possible_scam: the AI isn't sure; shown with a warning
//   ad: not in an ads category, but the AI or two signs (adSignals) say it may be marketing; shown with a label
// Where you placed an email yourself, it isn't second-guessed as an ad.
export function suspicionOf(email) {
  const read = aiReadOf(email), looks = read?.looks_like || 'normal', why = read?.looks_like_reason || '';
  if (looks === 'scam' && !notScam(email)) return { kind: 'scam', reason: why };
  if ((looks === 'possible_scam' || looks === 'scam') && !notScam(email)) return { kind: 'possible_scam', reason: why };
  const placement = placementOf(email);
  if (adsIds().has(placement.category) || placement.by.kind === 'you') return { kind: null, reason: '' };
  if (looks === 'ad' || looks === 'maybe_ad') return { kind: 'ad', reason: why || 'The AI thinks it may be marketing' };
  const signals = Categories.adSignals(email);
  return signals.length >= 2 ? { kind: 'ad', reason: capitalizeFirst(signals.join(', ')) } : { kind: null, reason: '' };
}
const capitalizeFirst = (words) => words.charAt(0).toUpperCase() + words.slice(1);
export const isScam = (email) => suspicionOf(email).kind === 'scam';
// in the inbox's All, Unread, Urgent and Muted: not an ads-only email and not a scam
export const inInbox = (email) => !adsOnly(email) && !isScam(email);
// emails per category: an email counts once in its category, and again only where a rule or your choice also shows it
export function categoryCounts(emails) {
  const counts = Object.fromEntries(categorySetup().categories.map((category) => [category.id, 0]));
  for (const email of emails) { const placement = placementOf(email); counts[placement.category] += 1; placement.alsoIn.forEach((id) => { counts[id] += 1; }); }
  return counts;
}
// why it is where it is, in words
export function placementReason(placement) {
  switch (placement.by.kind) {
    case 'you': return 'You chose this for this conversation';
    case 'rule': return `Rule: ${placement.by.name}`;
    case 'ai': return `The AI's reading${placement.by.reason ? `: ${placement.by.reason}` : ''}`;
    default: return 'No rule matched: the default category';
  }
}

export async function saveCategories(next) {
  const { setup, problems } = await api.setCategories(next);
  state.categories = setup;
  rescore(); // urgency rules may have changed
  if (problems.length) toast(`Saved, without: ${problems.join('; ')}`);
  return { setup, problems };
}

// moving one email: just this conversation, or every email from its sender (or its whole domain) from now on.
// A sender rule goes to the top, so it wins over the rules below it.
export async function chooseCategory(email, category, scope = 'this') {
  const setup = structuredClone(categorySetup());
  if (scope === 'this') setup.choices[email.key] = { category, alsoIn: [] };
  else {
    const rule = Categories.senderRule(email, category, { whole: scope === 'domain' });
    setup.rules = [rule, ...setup.rules.filter((existing) => existing.id !== rule.id)];
    delete setup.choices[email.key];
  }
  await saveCategories(setup);
  toast(scope === 'this' ? `Moved to ${categoryName(category)}` : `Mail from ${scope === 'domain' ? Categories.domainOf(email.fromAddress) : email.fromAddress} now goes to ${categoryName(category)}`);
}
export async function forgetChoice(email) {
  const setup = structuredClone(categorySetup());
  delete setup.choices[email.key];
  await saveCategories(setup);
}

// ---------- the AI's proposal ----------
// emails: what to show the AI (sender, subject, preview, labels: never the body)
export async function suggestCategories(words, emails) {
  const sample = emails.slice(0, 80).map((email) => ({ from: email.fromAddress, subject: email.subject, preview: email.snippet, labels: email.labelIds }));
  try {
    const proposal = await api.suggestCategories({ words, current: categorySetup(), sample });
    // every question starts on "only in one": showing mail in two categories is your choice, never a default
    state.categoryProposal = { ...proposal, words, answers: Object.fromEntries(proposal.questions.map((question) => [question.id, 'only'])) };
  } catch (error) { toast(`Couldn't get a proposal: ${errorText(error)}`); }
}
export function answerQuestion(questionId, answer) {
  state.categoryProposal = { ...state.categoryProposal, answers: { ...state.categoryProposal.answers, [questionId]: answer } };
}
export async function applyProposal() {
  const proposal = state.categoryProposal;
  const { setup } = Categories.fromProposal(proposal, proposal.answers, categorySetup());
  await saveCategories(setup);
  state.categoryProposal = null;
  toast(`Using ${setup.categories.length} categories and ${setup.rules.length} rules`);
}
export const discardProposal = () => { state.categoryProposal = null; render(); };
