'use client';

// Compatibility facade: existing imports retain the same API while data lives with each concept.

export type { ExplorerData } from '@/Function/sync/explorerPatch';

export type {
  AgentRun,
  ClaywareObject,
  ClaywareObjectWithChildren,
  ApprovalState,
  CustomColumnWithValues,
  DataTable,
  DataTableColumn,
  DataTableColumnType,
  ElementApproval,
  ElementComment,
  ElementEdgeWithElement,
  ElementReaction,
  ElementWithDetails,
  Notification,
  NotificationKind,
  Phase,
  PortfolioWithObjects as StrategyWithObjects,
  Worker,
  WorkerAvailability,
  WorkerAvailabilityKind,
} from '@/types/database';

export { invalidateElementDetail } from '@/Function/sync/explorerCache';

export { useObjects } from '@/Function/sync/explorerData';

export {
  createObject,
  createObjectTab,
  deleteObject,
  deleteObjectTab,
  fetchObjectLabels,
  renameObjectPrefix,
  reorderObjects,
  reorderObjectTabs,
  updateObject,
  useObjectTabs,
} from '@/hooks/objectData';

export {
  addElementAssignee,
  addElementToObject,
  createElement,
  createSubElement,
  decideApproval,
  deleteElement,
  deleteElements,
  fetchElementApprovals,
  fetchElementWithDetails,
  fetchElementsWithDetails,
  getElementEdges,
  removeElementAssignee,
  removeElementFromObject,
  reorderElements,
  restoreElementsField,
  setElementIsApproval,
  updateElement,
  updateElements,
  noticeElementSaveFailed,
  isElementSaveRefused,
  useElementBlockers,
  useElementById,
  useSubElements,
  type SubElement,
} from '@/hooks/elementData';

export {
  createCustomColumn,
  deleteCustomColumn,
  fetchCustomColumnsWithValues,
  fetchElementCustomColumnsWithValues,
  fetchRecordFields,
  isPropertyWriteRefused,
  noticePropertyValueFailed,
  setCustomColumnValue,
  setRecordFieldValue,
  updateCustomColumn,
  type RecordKind,
} from '@/Function/property/data';

export {
  assignWorkersToElement,
  noticeSkippedAssignees,
  noticeAssignmentFailed,
  createWorker,
  deleteWorker,
  fetchAllWorkers,
  fetchAssignableWorkers,
  fetchWorkerAvailability,
  updateWorker,
  useAssignableWorkers,
  useWorkerAvailability,
  useWorkerById,
  useWorkerCommitments,
  useWorkers,
  useWorkersByIds,
} from '@/hooks/teamData';

export {
  createActivitySpace,
  deleteActivitySpace,
  fetchSpaceGuests,
  updateActivitySpace,
  useActivitySpaces,
  type SpaceGuest,
} from '@/Function/space/data';

export {
  addDataTableColumn,
  addDataTableColumns,
  bulkInsertDataTableRows,
  createDataTable,
  useDataTables,
} from '@/hooks/tableData';

export {
  archiveNotification,
  markAllNotificationsRead,
  markNotificationRead,
  notifyAboutElement,
  useNotifications,
} from '@/hooks/notificationData';

export {
  createElementTemplate,
  deleteElementTemplate,
  updateElementTemplate,
  useElementTemplates,
} from '@/hooks/templateData';

export {
  CARRY_OVER_REASON_PREFIX,
  createElementComment,
  deleteElementComment,
  fetchCommentReactions,
  fetchElementComments,
  invalidateCarryOverReasons,
  toggleReaction,
  usePortfolioReactions,
  updateElementComment,
  useCarryOverReasons,
  useElementCommentActivity,
  withCommentActivity,
  useElementComments,
} from '@/hooks/commentData';

export { globalSearch, type SearchResult } from '@/Function/shared/searchData';

export {
  pingAgentRuntime,
  useAgentRun,
  type AgentStartOutcome,
} from '@/AIP/ai/agentData';

export {
  addIntentBinding,
  addIntentLineage,
  addPortfolioChild,
  createIntent,
  createPortfolio,
  createPortfolioComment,
  deleteIntent,
  deletePortfolio,
  deletePortfolioComment,
  fetchPortfolioElements,
  removeIntentBinding,
  removePortfolioChild,
  linkObjectToPortfolio,
  unlinkObjectFromPortfolio,
  updateIntent,
  updatePortfolio,
  placePortfolio,
  useIntentBindingsForTargets,
  usePortfolios,
  usePortfoliosInSpace,
  usePortfolioComments,
  usePortfolioIntentBundle,
  portfolioIntentBundleKey,
  type IntentBundle,
} from '@/hooks/portfolioData';

export {
  closePhase,
  createPhase,
  deletePhase,
  fetchPhaseCandidates,
  reopenPhase,
  updatePhase,
  usePhaseReschedules,
  usePhases,
  type PhaseReschedule,
} from '@/hooks/phaseData';

export {
  createObjectMilestone,
  deleteObjectMilestone,
  updateObjectMilestone,
  useObjectMilestones,
} from '@/hooks/milestoneData';
