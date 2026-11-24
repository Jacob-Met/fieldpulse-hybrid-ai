import type { CaptureInput, Severity, StructuredDefect, Trade } from '../types';

export const severities: Severity[] = ['critical', 'high', 'medium', 'low'];
export const trades: Trade[] = ['mechanical', 'electrical', 'structural', 'plumbing', 'general'];

const tradeSignals: Record<Trade, RegExp> = {
  electrical: /\b(?:electrical|energized|electri[ck]|panel|wire|wiring|cable|conduit|breaker|arcing|busbar|inverter|photovoltaic|grounding|junction box|combiner|pv)\b/i,
  structural: /\b(?:concrete|spall(?:ing|ed)?|rebar|reinforcement|column|slab|beam|crack(?:ed|ing)?|settlement|deflection|delaminat\w*)\b/i,
  mechanical: /\b(?:pump|hvac|air handler|ahu|bearing|blower|belt|fan|shaft|chiller|duct|compressor|vibrat\w*)\b/i,
  plumbing: /\b(?:pipe|piping|flange|valve|water|drain|leak(?:ing|age)?|seepage|condensate|gasket)\b/i,
  general: /$a/
};

const categories: Record<Trade, string> = {
  electrical: 'Electrical protection and enclosures',
  structural: 'Structural condition and load path',
  mechanical: 'Equipment condition and guarding',
  plumbing: 'Fluid containment and drainage',
  general: 'Site condition and access'
};

const safetyActions: Record<Severity, string> = {
  critical: 'Keep people clear. Alert the site supervisor immediately and follow the site emergency procedure.',
  high: 'Restrict access to the affected area and request prompt assessment by the responsible qualified trade.',
  medium: 'Flag the location for the site supervisor. Arrange a qualified inspection before disturbing the condition.',
  low: 'Document the location and ask the responsible trade to verify the condition during scheduled review.'
};

const criticalSignal = /\b(?:arcing|sparking|electrical fire|electric shock|gas (?:odor|odour|leak)|smell of gas|active collapse|falling concrete|exposed (?:live|energized)|live (?:wire|conductor)s?)\b/i;
const highSignal = /\b(?:exposed|unguarded|missing guard|overheat\w*|overheated|scorch\w*|burnt|loose connection|deflect\w*|spall\w*|severe|deep crack|active leak|leaking|fractur\w*|delaminat\w*|trip hazard)\b/i;
const lowSignal = /\b(?:cosmetic|paint|label|sticker|scuff|housekeeping)\b/i;

function plainText(value: string, max: number): string {
  return value.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function fieldEvidence(input: CaptureInput) {
  return { note: plainText(input.note, 3000), measurement: plainText(input.measurement, 250), site: input.siteId, photoCount: input.photos.length };
}

export function rulesTriage(input: CaptureInput): StructuredDefect {
  const evidence = fieldEvidence(input);
  const text = [evidence.note, evidence.measurement].join(' ');
  const trade = (['electrical', 'structural', 'mechanical', 'plumbing'] as const).find(candidate => tradeSignals[candidate].test(text)) ?? 'general';
  let severity: Severity = 'medium';
  let reasoning = 'Routine review pending inspection. The observation does not establish the extent of work.';
  if (criticalSignal.test(text)) {
    severity = 'critical';
    reasoning = 'The observation mentions a potential immediate hazard. Confirm the condition from a safe location.';
  } else if (highSignal.test(text)) {
    severity = 'high';
    reasoning = 'The observation contains a condition flagged for prompt qualified review.';
  } else if (lowSignal.test(text)) {
    severity = 'low';
    reasoning = 'The note describes a finish, labeling or housekeeping item. Verify that scope on site.';
  }
  const title = evidence.note.split(/[.!?](?:\s|$)/)[0]?.slice(0, 90).trim() || 'Field observation';
  return { title, trade, severity, codeCategory: categories[trade], safetyAction: safetyActions[severity], reasoning,
    confidence: trade === 'general' ? 0.45 : 0.65 };
}

export function hasFields(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readText(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u0008\u000E-\u001F]/.test(value)) {
    throw new Error('The response contained missing or invalid text.');
  }
  return value.trim();
}

export function parseTriage(raw: string, baseline: StructuredDefect): StructuredDefect {
  if (raw.length > 4000) throw new Error('Oversized triage output.');
  const row: unknown = JSON.parse(raw);
  if (!hasFields(row)) throw new Error('Invalid triage object.');
  const trade = trades.find(t => t === row.trade);
  const candidate = severities.find(s => s === row.severity);
  if (!trade || !candidate) throw new Error('Invalid triage classification.');
  const title = readText(row.title, 120);
  const reasoning = readText(row.reasoning, 450);
  // A generated classification cannot downgrade a high-priority local hazard flag.
  const safetyFloor = baseline.severity === 'critical' || baseline.severity === 'high';
  const severity = safetyFloor && severities.indexOf(baseline.severity) < severities.indexOf(candidate) ? baseline.severity : candidate;
  return { title, trade, severity, reasoning: severity === candidate ? reasoning : baseline.reasoning, codeCategory: categories[trade],
    safetyAction: safetyActions[severity], confidence: baseline.confidence };
}
