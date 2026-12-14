'use client';

import type { MissionData } from '@/hooks/portfolioMissionData';
import type { PortfolioDelegation } from '@/types/database';
import {
  type ActionState, type MissionBindingRow, type MissionElementRow, type MissionMeasureRow,
} from './missionModel';

// What the Portfolio page's work and its record share, and the record's own
// parts — what was produced and what was approved, each shown once there is
// any. The Execution tab's Objects and Elements are in
// MissionExecution. The tabs place them above their widget boards
// (PortfolioShell).

export interface MissionContext {
  portfolioId: string;
  portfolioName: string;
  spaceId: string | null;
  canEdit: boolean;
  measures: MissionMeasureRow[];
  bindings: MissionBindingRow[];
  elements: MissionElementRow[];
  mission: MissionData;
  /** False until the runs and dependencies are read; until then nothing counts as ready. */
  missionLoaded: boolean;
  /** How far the Portfolio's AI work goes on its own. */
  delegation: PortfolioDelegation;
  setDelegation: (d: PortfolioDelegation) => Promise<void>;
  /** The definition the Portfolio's Elements follow. */
  definitionId: string | null;
  setDefinition: (id: string | null) => Promise<void>;
  refetch: () => void;
  /** Elements open their Object, as everywhere on this page. */
  onOpenElement: (elementId: string) => void;
}

export const STATE_LABEL: Record<ActionState, string> = {
  done: 'Done', running: 'Running', waiting: 'Waiting', blocked: 'Blocked', failed: 'Failed', todo: 'To do', cancelled: 'Cancelled',
};

export function stateColor(state: ActionState): string {
  switch (state) {
    case 'done': return 'var(--status-success)';
    case 'running': return 'var(--status-info)';
    case 'waiting': return 'var(--status-warning)';
    case 'blocked': case 'failed': return 'var(--status-danger)';
    default: return 'var(--text-tertiary)';
  }
}
