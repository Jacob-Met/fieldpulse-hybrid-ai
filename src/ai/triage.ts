import type { CaptureInput, Severity, StructuredDefect, Trade, TriageFields } from '../types';

export const severities: Severity[] = ['critical', 'high', 'medium', 'low'];
export const trades: Trade[] = ['mechanical', 'electrical', 'structural', 'plumbing', 'general'];

const tradeSignals: Record<Trade, RegExp> = {
  electrical: /\b(?:electrical|energized|electri[ck]|panel|wire|wiring|cable|conduit|breaker|arcing|busbar|inverter|photovoltaic|grounding|junction box|combiner|pv)\b/i,
  structural: /\b(?:concrete|spall(?:ing|ed)?|rebar|reinforcement|column|slab|beam|crack(?:ed|ing)?|settlement|deflection|delaminat\w*)\b/i,
  mechanical: /\b(?:pump|hvac|air handler|ahu|bearing|blower|belt|fan|shaft|chiller|duct|compressor|vibrat\w*)\b/i,
  plumbing: /\b(?:pipe|piping|flange|valve|water|drain|leak(?:ing|age)?|seepage|condensate|gasket)\b/i,
  general: /$a/
};

function matchTrade(text: string): Trade {
  return (['electrical', 'structural', 'mechanical', 'plumbing'] as const).find(trade => tradeSignals[trade].test(text)) ?? 'general';
}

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

export function triageFields(severity: Severity, trade: Trade): TriageFields {
  return { severity, trade, codeCategory: categories[trade], safetyAction: safetyActions[severity] };
}

const criticalSignal = /\b(?:arcing|sparking|electrical fire|electric shock|gas (?:odor|odour|leak)|smell of gas|active collapse|falling concrete|exposed (?:live|energized)|live (?:wire|conductor)s?)\b/i;
const highSignal = /\b(?:exposed|unguarded|missing (?:safety |protective )?guard|(?:no|without) (?:a |an )?(?:safety |protective )?guard|guard (?:is )?(?:missing|absent)|overheat\w*|overheated|scorch\w*|burnt|loose connection|deflect\w*|spall\w*|severe|deep crack|active leak|leaking|fractur\w*|delaminat\w*|trip hazard)\b/i;
const lowSignal = /\b(?:cosmetic|paint|label|sticker|scuff|housekeeping)\b/i;
const contrastWords = /\b(?:but|however|although|yet|except)\b/i;
const clauseBoundary = new RegExp('[.!?;\\n]|' + contrastWords.source, 'i');

// Only suppress a hazard on an explicit, local negation. A new clause resets its scope.
function mentionsHazard(text: string, signal: RegExp): boolean {
  const negativePrefix = /\b(?:no(?: longer)?|without|neither|not)\s+(?:(?:visible|active|apparent|current|observed|reported|any|signs? of|evidence of|indications? of)\s+)*$/i;
  const negativeSuffix = /^\s*(?:(?:is|was|were|could be|has been)\s+)?(?:not\s+(?:observed|seen|detected|present|found|noted|reported)|absent)\b/i;
  const matcher = new RegExp(signal.source, 'gi');
  for (const clause of text.split(clauseBoundary)) {
    let previousEnd = 0;
    let lastNegated = false;
    for (const match of clause.matchAll(matcher)) {
      const prefix = clause.slice(0, match.index);
      const joining = clause.slice(previousEnd, match.index);
      const suffix = clause.slice(match.index + match[0].length);
      const sharedNegation: boolean = lastNegated && /^\s*,?\s*(?:(?:or|and|nor)\s*)?$/i.test(joining);
      lastNegated = sharedNegation || negativePrefix.test(prefix) || negativeSuffix.test(suffix);
      if (!lastNegated) return true;
      previousEnd = match.index + match[0].length;
    }
  }
  return false;
}

function normalizeLines(value: string): string {
  return value.replace(/[\s\u0000-\u001F\u007F]+/g, run => /[\r\n]/.test(run) ? '\n' : ' ').trim();
}

// A preliminary moisture correlation needs a stated liquid condition. Equipment
// names and questions about possible leaks do not establish an observation.
const moistureCondition = /\b(?:(?:water|condensate|liquid) (?:is |was )?(?:leaking|seeping|dripping|pooling|ponding|pooled|beneath)|(?:water|condensate|moisture) (?:was |is )?(?:observed|visible|present|detected))\b/i;
// Accept a water reading on its own or with an observation or location.
// In "standing water sensor", the phrase instead describes the equipment.
const standingWater = /\b(?:standing|pooled|pooling|ponding) water(?=\s*$| (?:at|in|on|near|by|beside|beneath|under|around|along|across|below|above|(?:was |is )?(?:observed|seen|visible|present|detected))\b)/i;
const qualifiedMoisture = /n['’]t\b|\b(?:no|not|never|neither|without|absent|possible|possibly|potential(?:ly)?|suspect(?:ed)?|maybe|may|might|could|if|whether|check|inspect|verify|monitor|history|previous(?:ly)?|resolved|ruled out)\b/i;
// Keep question marks as terminators and decimal points inside field readings.
const moistureBoundary = new RegExp('(\\.(?!\\d)|[!?;\\n]|' + contrastWords.source + ')', 'i');

export function hasObservedMoisture(note: string, measurement: string): boolean {
  const fields = [normalizeLines(note.slice(0, 8000)), normalizeLines(measurement.slice(0, 250))];
  for (const field of fields) {
    const parts = field.split(moistureBoundary);
    for (let i = 0; i < parts.length; i += 2) {
      const clause = parts[i]!;
      if (parts[i + 1] !== '?' && (moistureCondition.test(clause) || standingWater.test(clause)) && !qualifiedMoisture.test(clause)) return true;
    }
  }
  return false;
}

function boundedLines(value: string, max: number): string {
  return normalizeLines(value.slice(0, max * 2)).slice(0, max);
}

function observationLines(input: CaptureInput) {
  return { note: boundedLines(input.note, 3000), measurement: boundedLines(input.measurement, 250) };
}

export function fieldEvidence(input: CaptureInput) {
  const { note, measurement } = observationLines(input);
  return { note: note.replaceAll('\n', ' '), measurement: measurement.replaceAll('\n', ' '), site: input.siteId, photoCount: input.photos.length };
}

export function rulesTriage(input: CaptureInput): StructuredDefect {
  const { note, measurement } = observationLines(input);
  // The capture controller accepts 8,000 raw note units and 200 reading units.
  // Keep the smaller model projection out of the hazard check.
  const hazardNote = normalizeLines(input.note.slice(0, 8000));
  const hazardText = [hazardNote, measurement].join('\n');
  const flatNote = note.replaceAll('\n', ' ');
  const flatReading = measurement.replaceAll('\n', ' ');
  const text = [flatNote, flatReading].join('\n');
  let severity: Severity = 'medium';
  let reasoning = 'Routine review pending inspection. The observation does not establish the extent of work.';
  if (mentionsHazard(hazardText, criticalSignal)) {
    severity = 'critical';
    reasoning = 'The observation mentions a potential immediate hazard. Confirm the condition from a safe location.';
  } else if (mentionsHazard(hazardText, highSignal)) {
    severity = 'high';
    reasoning = 'The observation contains a condition flagged for prompt qualified review.';
  } else if (lowSignal.test(text)) {
    severity = 'low';
    reasoning = 'The note describes a finish, labeling or housekeeping item. Verify that scope on site.';
  }
  let trade = matchTrade(text);
  if (trade === 'general' && (severity === 'high' || severity === 'critical') && note !== hazardNote) {
    trade = matchTrade([hazardNote.replaceAll('\n', ' '), flatReading].join('\n'));
  }
  const title = flatNote.split(/[.!?](?:\s|$)/)[0]?.slice(0, 90).trim() || 'Field observation';
  return { title, ...triageFields(severity, trade), reasoning,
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
  return { title, ...triageFields(severity, trade), reasoning: severity === candidate ? reasoning : baseline.reasoning, confidence: baseline.confidence };
}
