import type { OriginStorageStatus, PersistenceRequestResult } from './field/origin-storage';

export type SiteId = 'mechanical' | 'solar' | 'parking';
export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type Trade = 'mechanical' | 'electrical' | 'structural' | 'plumbing' | 'general';
export type SyncState = 'LOCAL_ONLY' | 'QUEUED_CLOUD' | 'SYNCED_FIRESTORE';
export type InferenceSource = 'rules' | 'browser-model' | 'native-model' | 'firebase-on-device' | 'firebase-cloud';
export type ExportFormat = 'json' | 'csv' | 'html';
export interface Position { x: number; y: number }
export interface PlanMeasurement { start: Position | null; end: Position | null; meters: number | null }
export interface SitePlan {
  id: SiteId; name: string; shortName: string; drawingNumber: string; revision: string;
  subtitle: string; width: number; height: number; scaleLabel: string; area: string; svg: string;
  calibration?: { metersPerSheetUnit: number; basis: 'sample-dimension' };
}
export interface TriageFields { severity: Severity; trade: Trade; codeCategory: string; safetyAction: string }
export interface StructuredDefect extends TriageFields { title: string; reasoning: string; confidence: number }
export const triageReviewLimits = { reason: 500, changes: 32 } as const;
export interface TriageCorrectionInput {
  correctionId: string; expectedRevision: number; severity: Severity; trade: Trade; reason: string;
}
export interface TriageCorrection extends TriageCorrectionInput { codeCategory: string; safetyAction: string; appliedAt: string }
export interface TriageReview { original: TriageFields; changes: TriageCorrection[] }
export const photoCalloutLimits = { perPhoto: 8, perRecord: 32, text: 120 } as const;
export interface PhotoCalloutInput {
  calloutId: string; expectedRevision: number; photoId: string; position: Position; text: string;
}
export interface PhotoCallout extends PhotoCalloutInput { appliedAt: string }
export interface InferenceResult { data: StructuredDefect; source: InferenceSource; latencyMs: number; modelLabel: string }
export interface NoteDraft { note: string; measurement: string; photos: File[] }
export interface CaptureInput extends NoteDraft { siteId: SiteId; position: Position; sample?: boolean }
export interface DefectRecord extends StructuredDefect {
  id: string; number: number; siteId: SiteId; position: Position; rawNote: string; measurement: string;
  photoIds: string[]; createdAt: string; updatedAt: string; syncState: SyncState;
  source: InferenceSource; latencyMs: number; modelLabel: string; reviewed: boolean;
  sample?: boolean; lastError?: string; attempts: number; revision: number; triageReview?: TriageReview;
  photoCallouts?: PhotoCallout[];
}
export interface Correlation { title: string; detail: string; defectIds: string[] }
export interface Remediation { defectIds: string[]; priority: Severity; action: string; trade: Trade; costLow: number; costHigh: number }
export interface InspectionReport {
  id: string; siteId: SiteId; createdAt: string; source: 'local-demo' | 'firebase-cloud';
  title: string; summary: string; correlations: Correlation[]; remediations: Remediation[];
  limitations: string[]; modelLabel: string;
  evidenceRevisions?: Record<string, number>;
}
export interface CloudReceipt { userId: string; reportId: string; acknowledgedAt: string; defectIds: string[]; revisions: Record<string, number> }
export interface ReportAcceptance { report: InspectionReport; acceptedRevisions: Record<string, number> }
export interface EscalationResult { report: InspectionReport; receipt?: CloudReceipt; message: string }
export interface Activity { id: string; at: string; text: string; kind: 'capture' | 'sync' | 'system' }
export interface AppState {
  siteId: SiteId; sites: readonly SitePlan[]; records: DefectRecord[]; selectedId: string | null; selectionIds: string[];
  position: Position | null; deadZone: boolean; online: boolean; busy: boolean; activity: Activity[];
  notice: string; report: InspectionReport | null; lastInference: InferenceResult | null;
  filter: Severity | 'all'; tradeFilter: Trade | 'all'; storageReady: boolean; cloudReady: boolean;
  routeLabel: string; escalating?: boolean; escalationNotice?: string; captureOpen: boolean; planMeasurement?: PlanMeasurement | null; registerQuery?: string;
  storageProtection?: OriginStorageStatus | null; storageChecking?: boolean;
  persistenceRequest?: PersistenceRequestResult | 'pending' | null;
}
export interface UIActions {
  onSite(id: SiteId): void; onToggleDeadZone(): void; onCapture(draft: NoteDraft): Promise<void>;
  onSelect(id: string): void; onFilter(value: Severity | 'all'): void; onTradeFilter(value: Trade | 'all'): void;
  onEscalate(): Promise<void>; onExport(format: ExportFormat): Promise<void>; onNewCapture(): void;
  onCloseCapture(): void; onMarkReviewed(id: string): Promise<void>; onZoom(direction: 'in' | 'out' | 'fit'): void;
  onCorrectTriage?(id: string, correction: TriageCorrectionInput): Promise<boolean>;
  onAddPhotoCallout?(id: string, callout: PhotoCalloutInput): Promise<boolean>;
  onGetPhoto?(id: string): Promise<Blob | null>;
  onEvidenceBundle?(): Promise<void>;
  onLayer?(layer: 'equipment' | 'services' | 'grid', visible: boolean): void;
  onToggleMeasuring?(): void;
  onLocateOnDrawing?(id: string): void;
  onRegisterQuery?(query: string): void;
  onCheckStorage?(): void;
  onProtectStorage?(): void;
}
