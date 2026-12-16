/**
 * Mémoire locale de l'assistant NLP (localStorage) : règles apprises, retours utilisateur (👍 / 👎) et historique.
 * Aucune donnée ne quitte le navigateur. Les structures chargées sont validées avant usage.
 */
import type { LearnedRule, NlpStep } from './nlpEngine';

const KEY = 'kjl-nlp-memory-v1';
const MAX_RULES = 50;
const MAX_FEEDBACK = 200;
const MAX_HISTORY = 12;

export interface NlpFeedback {
  id: string;
  utterance: string;
  rating: 'positive' | 'negative';
  intentName: string;
  engine: string;
  createdAt: string;
}
export interface NlpMemory { rules: LearnedRule[]; feedback: NlpFeedback[]; history: string[] }

export const emptyMemory = (): NlpMemory => ({ rules: [], feedback: [], history: [] });
const uid = () => Math.random().toString(36).slice(2, 10);

function isRule(v: unknown): v is LearnedRule {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return typeof r.id === 'string' && typeof r.pattern === 'string' && typeof r.name === 'string' && Array.isArray(r.steps);
}
function isFeedback(v: unknown): v is NlpFeedback {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return typeof r.id === 'string' && typeof r.utterance === 'string' && (r.rating === 'positive' || r.rating === 'negative');
}

export function loadMemory(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): NlpMemory {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return emptyMemory();
    const p = JSON.parse(raw) as Partial<NlpMemory>;
    return {
      rules: Array.isArray(p.rules) ? p.rules.filter(isRule) : [],
      feedback: Array.isArray(p.feedback) ? p.feedback.filter(isFeedback) : [],
      history: Array.isArray(p.history) ? p.history.filter((h): h is string => typeof h === 'string').slice(0, MAX_HISTORY) : [],
    };
  } catch { return emptyMemory(); }
}

export function saveMemory(m: NlpMemory, storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): void {
  try { storage?.setItem(KEY, JSON.stringify(m)); } catch { /* quota */ }
}

export function addRule(m: NlpMemory, pattern: string, name: string, steps: NlpStep[]): NlpMemory {
  const p = pattern.trim();
  if (p.length < 3 || !steps.length) return m;
  const rule: LearnedRule = { id: 'rule_' + uid(), name: name.trim() || p, pattern: p, steps: JSON.parse(JSON.stringify(steps)) as NlpStep[], createdAt: new Date().toISOString(), hits: 0 };
  const rules = [rule, ...m.rules.filter(r => r.pattern.toLowerCase() !== p.toLowerCase())].slice(0, MAX_RULES);
  return { ...m, rules };
}
export const removeRule = (m: NlpMemory, id: string): NlpMemory => ({ ...m, rules: m.rules.filter(r => r.id !== id) });

export function addFeedback(m: NlpMemory, fb: Omit<NlpFeedback, 'id' | 'createdAt'>): NlpMemory {
  const entry: NlpFeedback = { ...fb, id: 'fb_' + uid(), createdAt: new Date().toISOString() };
  return { ...m, feedback: [entry, ...m.feedback].slice(0, MAX_FEEDBACK) };
}
export function pushHistory(m: NlpMemory, utterance: string): NlpMemory {
  const u = utterance.trim();
  if (!u) return m;
  return { ...m, history: [u, ...m.history.filter(h => h !== u)].slice(0, MAX_HISTORY) };
}
