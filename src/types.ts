export type SiteId = 'mechanical' | 'solar' | 'parking';
export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type Trade = 'mechanical' | 'electrical' | 'structural' | 'plumbing' | 'general';
export type SyncState = 'LOCAL_ONLY' | 'QUEUED_CLOUD' | 'SYNCED_FIRESTORE';
export type InferenceSource = 'rules' | 'browser-model' | 'native-model';
export type ExportFormat = 'json' | 'csv' | 'html';
export interface Position { x: number; y: number }
export interface SitePlan {
  id: SiteId; name: string; shortName: string; drawingNumber: string; revision: string;
  subtitle: string; width: number; height: number; scaleLabel: string; area: string; svg: string;
}
export interface StructuredDefect {
  title: string; severity: Severity; trade: Trade; codeCategory: string;
  safetyAction: string; reasoning: string; confidence: number;
}
export interface InferenceResult { data: StructuredDefect; source: InferenceSource; latencyMs: number; modelLabel: string }
export interface NoteDraft { note: string; measurement: string; photos: File[] }
export interface CaptureInput extends NoteDraft { siteId: SiteId; position: Position; sample?: boolean }
export interface DefectRecord extends StructuredDefect {
  id: string; number: number; siteId: SiteId; position: Position; rawNote: string; measurement: string;
  photoIds: string[]; createdAt: string; updatedAt: string; syncState: SyncState;
  source: InferenceSource; latencyMs: number; modelLabel: string; reviewed: boolean;
  sample?: boolean; lastError?: string; attempts: number; revision: number;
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
export interface EscalationResult { report: InspectionReport; receipt?: CloudReceipt; message: string }
export interface Activity { id: string; at: string; text: string; kind: 'capture' | 'sync' | 'system' }
export interface AppState {
  siteId: SiteId; sites: readonly SitePlan[]; records: DefectRecord[]; selectedId: string | null; selectionIds: string[];
  position: Position | null; deadZone: boolean; online: boolean; busy: boolean; activity: Activity[];
  notice: string; report: InspectionReport | null; lastInference: InferenceResult | null;
  filter: Severity | 'all'; tradeFilter: Trade | 'all'; storageReady: boolean; cloudReady: boolean;
  routeLabel: string; captureOpen: boolean;
}
export interface UIActions {
  onSite(id: SiteId): void; onToggleDeadZone(): void; onCapture(draft: NoteDraft): Promise<void>;
  onSelect(id: string): void; onFilter(value: Severity | 'all'): void; onTradeFilter(value: Trade | 'all'): void;
  onEscalate(): Promise<void>; onExport(format: ExportFormat): Promise<void>; onNewCapture(): void;
  onCloseCapture(): void; onMarkReviewed(id: string): Promise<void>; onZoom(direction: 'in' | 'out' | 'fit'): void;
  onGetPhoto?(id: string): Promise<Blob | null>;
  onEvidenceBundle?(): Promise<void>;
  onLayer?(layer: 'equipment' | 'services' | 'grid', visible: boolean): void;
}
