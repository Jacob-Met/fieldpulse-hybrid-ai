import type { DefectRecord, Severity, SiteId, Trade } from '../types';

type Sample = [SiteId, number, number, string, Severity, Trade, string, string, string, string];
const observations: Sample[] = [
  ['mechanical', .292, .382, 'Condensate pooling at AHU-01', 'medium', 'mechanical', 'Water beneath the cooling coil and staining on the slab.', '12 mm pool depth', 'Condensate drainage', 'Barricade the wet surface and inspect trap drainage.'],
  ['mechanical', .589, .399, 'Vibration at pump coupling', 'high', 'mechanical', 'Pump P-02 has a rough bearing sound and visible movement near its guard.', '8.2 mm/s RMS', 'Rotating equipment', 'Keep clear of the rotating assembly and request qualified isolation.'],
  ['mechanical', .816, .317, 'Open electrical enclosure', 'critical', 'electrical', 'Panel DP-1 cover does not latch. Internal wiring is visible from the aisle.', 'Door gap 28 mm', 'Electrical enclosure protection', 'Restrict access and notify an authorized electrician.'],
  ['solar', .317, .384, 'Loose module clamp', 'high', 'structural', 'End clamp appears displaced on the north array row.', '6 mm movement', 'Module attachment', 'Restrict access below and request racking inspection.'],
  ['solar', .725, .624, 'Abraded DC cable sheath', 'high', 'electrical', 'Cable touches the edge of a rail near the inverter approach.', '24 mm contact length', 'DC wiring protection', 'Keep clear of the circuit and request qualified electrical review.'],
  ['parking', .448, .432, 'Spalling at column C3', 'high', 'structural', 'Loose cover concrete and rust staining at the column head.', '120 × 85 mm patch', 'Concrete condition', 'Keep the area below clear pending a structural review.'],
  ['parking', .741, .676, 'Ponding at deck drain', 'medium', 'plumbing', 'Water remains around the inlet after the adjacent bay has drained.', '18 mm standing water', 'Deck drainage', 'Mark the wet area and have the drain assessed.'],
];

export function sampleRecords(): DefectRecord[] {
  // Samples share an ordered fixture date so they remain distinct from field observations.
  return observations.map(([siteId, x, y, title, severity, trade, rawNote, measurement, codeCategory, safetyAction], index) => {
    const number = index + 1;
    const createdAt = new Date(Date.UTC(2026, 5, 12, 9, index * 7)).toISOString();
    return {
      id: 'sample-' + siteId + '-' + number, number, siteId, position: { x, y }, title, severity, trade,
      rawNote, measurement, codeCategory, safetyAction, reasoning: 'Training observation supplied with the sample drawing.',
      confidence: 0, photoIds: [], createdAt, updatedAt: createdAt, syncState: 'LOCAL_ONLY',
      source: 'rules', latencyMs: 0, modelLabel: 'Training fixture', reviewed: false, sample: true, attempts: 0, revision: 1,
    };
  });
}
