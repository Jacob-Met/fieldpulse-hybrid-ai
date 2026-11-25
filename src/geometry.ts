import type { Position, SitePlan } from './types';

export interface PlanDistance { sheetUnits: number; meters: number | null }

// Sheet aspect ratio matters. Normalized x/y are not equal physical distances.
// The optional sample calibration estimates drawing length, never site clearance.
export function planDistance(plan:Pick<SitePlan,'width'|'height'|'calibration'>,a:Position,b:Position):PlanDistance|null {
  if (![plan.width,plan.height].every(n=>Number.isFinite(n)&&n>0) ||
      ![a.x,a.y,b.x,b.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1)) return null;
  const sheetUnits=Math.hypot((b.x-a.x)*plan.width,(b.y-a.y)*plan.height);
  if (!Number.isFinite(sheetUnits)) return null;
  const scale=plan.calibration;
  const meters=scale?.basis==='sample-dimension' && Number.isFinite(scale.metersPerSheetUnit) && scale.metersPerSheetUnit>0
    ? sheetUnits*scale.metersPerSheetUnit : null;
  return {sheetUnits,meters:meters!==null&&Number.isFinite(meters)?meters:null};
}
