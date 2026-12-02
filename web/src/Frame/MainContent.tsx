'use client';

import { ClaywareCopilotPanel } from '@/AIP/ai/ClaywareCopilotPanel';
import type { CopilotSubject } from '@/AIP/ai/useClaywareCopilot';
import dynamic from 'next/dynamic';
import type { NavigationState } from '@/types/navigation';
import { setActiveDomainId } from '@/Function/space/domainsStore';
import { useState } from 'react';

// Every view is split into its own chunk and fetched only when the user
// opens that activity, so the first paint ships less JS. The landing view
// is 'inbox'; the Object / Element views pull the heaviest leaf deps (Gantt,
// Calendar, Resource, Element detail, the note editor), which is exactly
// what we don't want in the entry bundle.
const viewLoading = () => (
  <div className="flex-1 flex items-center justify-center bg-card text-[13px] text-muted-foreground">
    Loading…
  </div>
);
const InboxView = dynamic(() => import('@/ActivitySpace/home/InboxView').then(m => m.InboxView), { ssr: false, loading: viewLoading });
const StrategyShell = dynamic(() => import('@/ActivitySpace/strategy/initiative/StrategyShell').then(m => m.StrategyShell), { ssr: false, loading: viewLoading });
const VisionView = dynamic(() => import('@/ActivitySpace/strategy/vision/VisionView').then(m => m.VisionView), { ssr: false, loading: viewLoading });
const PhaseView = dynamic(() => import('@/ActivitySpace/strategy/phase/PhaseView').then(m => m.PhaseView), { ssr: false, loading: viewLoading });
const PeopleView = dynamic(() => import('@/ActivitySpace/people/PeopleView').then(m => m.PeopleView), { ssr: false, loading: viewLoading });
const TimelineView = dynamic(() => import('@/ActivitySpace/strategy/timeline/TimelineView').then(m => m.TimelineView), { ssr: false, loading: viewLoading });
const NotebookSurface = dynamic(() => import('@/ActivitySpace/artifacts/notebook/NotebookSurface').then(m => m.NotebookSurface), { ssr: false, loading: viewLoading });
const ElementsListView = dynamic(() => import('@/ActivitySpace/execution/element/ElementsListView').then(m => m.ElementsListView), { ssr: false, loading: viewLoading });
const MyElementsView = dynamic(() => import('@/ActivitySpace/home/MyElementsView').then(m => m.MyElementsView), { ssr: false, loading: viewLoading });
const AutomationView = dynamic(() => import('@/Function/automation/AutomationView').then(m => m.AutomationView), { ssr: false, loading: viewLoading });
const DomainView = dynamic(() => import('@/ActivitySpace/execution/domain/DomainView').then(m => m.DomainView), { ssr: false, loading: viewLoading });
const DomainsView = dynamic(() => import('@/ActivitySpace/execution/domain/DomainsView').then(m => m.DomainsView), { ssr: false, loading: viewLoading });
const TableView = dynamic(() => import('@/ActivitySpace/table').then(m => m.TableView), { ssr: false, loading: viewLoading });
const FilesView = dynamic(() => import('@/ActivitySpace/artifacts').then(m => m.FilesView), { ssr: false, loading: viewLoading });
const SlidesView = dynamic(() => import('@/ActivitySpace/artifacts/slides').then(m => m.SlidesView), { ssr: false, loading: viewLoading });
const MyCalendarView = dynamic(() => import('@/ActivitySpace/home/MyCalendarView').then(m => m.MyCalendarView), { ssr: false, loading: viewLoading });
const ProfileView = dynamic(() => import('@/ActivitySpace/home/ProfileView').then(m => m.ProfileView), { ssr: false, loading: viewLoading });
const SustainmentConsole = dynamic(() => import('@/ActivitySpace/sustainment/console/SustainmentConsole').then(m => m.SustainmentConsole), { ssr: false, loading: viewLoading });
const SustainmentView = dynamic(() => import('@/ActivitySpace/sustainment/SustainmentView').then(m => m.SustainmentView), { ssr: false, loading: viewLoading });
const SettingsView = dynamic(() => import('@/Function/settings/SettingsView').then(m => m.SettingsView), { ssr: false, loading: viewLoading });


interface MainContentProps {
  activeActivity: string;
  navigation: NavigationState;
  onNavigate: (nav: Partial<NavigationState>) => void;
  onViewChange?: (view: string) => void;
  /** Open an item (a Strategy, an Element) in a shell tab of its own —
   *  the shell routes it; without it, opens navigate this tab in place. */
  onOpenItem?: (view: string, nav?: Partial<NavigationState>) => void;
  /** Open a screen and what it shows in this tab, as one step of its history. */
  onOpenHere?: (view: string, nav?: Partial<NavigationState>) => void;
  onOpenSettings: () => void;
  onRefresh?: () => void;
  pendingNewNote?: number;
  onNewNoteHandled?: () => void;
  activeDomainId?: string | null;
  /** The AI screen's shrink button: back to the pop-up. */
  onMinimizeAi?: () => void;
  /** The AI screen's subject — the same one the pop-up carries (the
   *  open, or last open, Strategy): context for a send, never powers. */
  aiSubject?: CopilotSubject;
}

export function MainContent({ activeActivity, navigation, onNavigate, onViewChange, onOpenItem, onOpenHere, onOpenSettings, onRefresh, pendingNewNote, onNewNoteHandled, activeDomainId, onMinimizeAi, aiSubject }: MainContentProps) {
  const notebookVisible = activeActivity === 'note';
  // The notebook stays mounted once opened (it keeps its editor state while
  // hidden), but it is not loaded until the user first opens it.
  const [notebookOpened, setNotebookOpened] = useState(notebookVisible);
  if (notebookVisible && !notebookOpened) setNotebookOpened(true);

  return (
    // The open screen is the page's main region, so assistive tech can jump
    // past the sidebar to it.
    <main className="flex-1 flex flex-col bg-card overflow-hidden">
      <div className="flex-1 flex flex-col overflow-hidden">
          {notebookOpened && <NotebookSurface
            visible={notebookVisible}
            navigation={navigation}
            onNavigate={onNavigate}
            onViewChange={onViewChange}
            onRefresh={onRefresh}
            pendingNewNote={pendingNewNote}
            onNewNoteHandled={onNewNoteHandled}
            activeDomainId={activeDomainId}
          />}


          {activeActivity === 'inbox' && (
            <div className="flex-1 overflow-hidden bg-card">
              <InboxView onNavigate={onNavigate} onViewChange={onViewChange} />
            </div>
          )}

          {(activeActivity === 'calendar' || activeActivity === 'schedule') && (
            <div className="flex-1 flex flex-col overflow-hidden bg-card">
              <MyCalendarView initialScope={activeActivity === 'schedule' ? 'space' : 'mine'} onNavigate={onNavigate} onViewChange={onViewChange} activeDomainId={activeDomainId} activeObjectId={navigation.objectId} />
            </div>
          )}

          {/* Automation's home is Settings since the 837 move (Function/automation);
              this screen is that surface under the main island's header,
              for a tab that still carries the view. The surface takes no
              Strategy opener — its one navigation out is to an Element a
              start made. */}
          {activeActivity === 'automation' && (
            <AutomationView
              onOpenElement={(id) => {
                if (onOpenItem) onOpenItem('domain-elements', { elementId: id });
                else { onNavigate({ elementId: id }); onViewChange?.('domain-elements'); }
              }} />
          )}

          {activeActivity === 'sustainment' && (
            <SustainmentView sustainmentId={navigation.sustainmentId ?? null}
              functionId={navigation.sustainmentFunctionId ?? null}
              onOpenFunction={(id) => onNavigate({ sustainmentFunctionId: id })}
              onAddFunction={() => { onNavigate({ sustainmentFunctionId: null, sustainmentAddFunction: true }); onViewChange?.('sustainment-console'); }} />
          )}

          {activeActivity === 'sustainment-console' && (
            <SustainmentConsole key={navigation.sustainmentId ?? 'new'} sustainmentId={navigation.sustainmentId ?? null}
              startAdding={!!navigation.sustainmentAddFunction}
              onStarted={() => onNavigate({ sustainmentAddFunction: false })}
              onSelectSustainment={(id) => onNavigate({ sustainmentId: id, sustainmentFunctionId: null, sustainmentAddFunction: false })}
              onOpenFunction={(sid, fid) => { onNavigate({ sustainmentId: sid, sustainmentFunctionId: fid, sustainmentAddFunction: false }); onViewChange?.('sustainment'); }} />
          )}

          {activeActivity === 'vision' && (
            <div className="flex-1 overflow-hidden bg-card">
              <VisionView visionId={navigation.visionId ?? null}
                onOpenPortfolio={(id, visionId) => { onNavigate({ strategyId: id, visionId }); onViewChange?.('strategy'); }}
                onOpenPortfolios={(visionId) => { if (onOpenHere) onOpenHere('strategy', { strategyId: null, visionId }); else { onNavigate({ strategyId: null, visionId }); onViewChange?.('strategy'); } }}
                onAddPortfolio={(visionId) => { onNavigate({ strategyId: null, visionId, strategyCreate: true }); onViewChange?.('strategy'); }} />
            </div>
          )}

          {activeActivity === 'strategy' && (
            <div className="flex-1 overflow-hidden bg-card">
              <StrategyShell
                visionId={navigation.visionId ?? null}
                onOpenVision={(visionId) => { onNavigate({ strategyId: null, visionId }); onViewChange?.('vision'); }}
                activeStrategyId={navigation.strategyId ?? null}
                createRequested={!!navigation.strategyCreate}
                onCreateHandled={() => onNavigate({ strategyCreate: null })}
                onSelectStrategy={(id) => onNavigate({ strategyId: id })}
                onOpenDomain={(domainId) => {
                  setActiveDomainId(domainId);
                  onNavigate({ objectId: null });
                  onViewChange?.('domain-overview');
                }}
                onOpenObject={(objectId, domainId) => {
                  if (domainId) setActiveDomainId(domainId);
                  onNavigate({ objectId, objectDomainId: domainId ?? undefined });
                  onViewChange?.('objects');
                }}
              />
            </div>
          )}

          {activeActivity === 'phase' && (
            <div className="flex-1 overflow-hidden bg-card">
              <PhaseView
                activeDomainId={activeDomainId ?? null}
                onOpenObject={(objectId, domainId) => {
                  if (domainId) setActiveDomainId(domainId);
                  onNavigate({ objectId });
                  onViewChange?.('objects');
                }}
                onOpenInitiative={(id) => {
                  onNavigate({ strategyId: id });
                  onViewChange?.('strategy');
                }}
              />
            </div>
          )}

          {/* Workload — the per-Worker load surface (ResourceView) promoted
              to a standalone Sustainment view. Domain scope comes from
              its own filter button. */}

          {activeActivity === 'timeline' && (
            <div className="flex-1 overflow-hidden bg-card">
              <TimelineView
                onSelectStrategy={(id) => {
                  onNavigate({ strategyId: id });
                  onViewChange?.('strategy');
                }}
                onOpenObject={(objectId, domainId) => {
                  if (domainId) setActiveDomainId(domainId);
                  onNavigate({ objectId });
                  onViewChange?.('objects');
                }}
              />
            </div>
          )}

          {activeActivity === 'domains' && (
            <div className="flex-1 overflow-auto bg-card">
              <DomainsView onOpen={(id) => { setActiveDomainId(id); onNavigate({ objectId: null, landOnTab: 'overview' }); onViewChange?.('domain-overview'); }} />
            </div>
          )}

          {/* The Domain itself: its page with the Overview and All Objects tabs,
              opening on Overview. */}
          {activeActivity === 'domain-overview' && (
            <DomainView
              surface="domain"
              navigation={{ ...navigation, objectId: null }}
              onNavigate={(nav) => { onNavigate(nav); if (nav.objectId) onViewChange?.('objects'); }}
              onRefresh={onRefresh}
              activeDomainId={activeDomainId}
              onViewChange={onViewChange}
              onOpenHere={onOpenHere}
            />
          )}

          {activeActivity === 'domain-elements' && (
            <div className="flex-1 flex flex-col overflow-hidden bg-card">
              <ElementsListView
                onRefresh={onRefresh}
                activeDomainId={activeDomainId}
                openElementId={navigation.elementId ?? null}
                onCloseOpenElement={() => {
                  // Back puts the Domain, Object and view open before ⌘K back.
                  const back = navigation.elementReturn;
                  onNavigate({ elementId: null, elementReturn: null });
                  if (!back) return;
                  if (back.objectId && back.objectDomainId) {
                    onNavigate({ objectId: back.objectId, objectDomainId: back.objectDomainId });
                  } else {
                    if (back.domainId && back.domainId !== activeDomainId) setActiveDomainId(back.domainId);
                    onNavigate({ objectId: back.objectId });
                  }
                  if (back.view !== 'domain-elements') onViewChange?.(back.view);
                }}
                onNavigate={onNavigate}
                onViewChange={onViewChange}
              />
            </div>
          )}

          {activeActivity === 'my-elements' && (
            <div className="flex-1 flex flex-col overflow-hidden bg-card">
              <MyElementsView
                onRefresh={onRefresh}
                onNavigate={onNavigate}
                onViewChange={onViewChange}
              />
            </div>
          )}

          {activeActivity === 'objects' && (
            <DomainView
              surface="objects"
              navigation={navigation}
              onNavigate={onNavigate}
              onRefresh={onRefresh}
              activeDomainId={activeDomainId}
              onViewChange={onViewChange}
              onOpenHere={onOpenHere}
            />
          )}

          {activeActivity === 'tables' && (
            <div className="flex-1 flex flex-col overflow-hidden bg-card">
              <TableView
                activeTableId={navigation.tableId ?? null}
                onSelectTable={(id) => onNavigate({ tableId: id })}
                browse={navigation.tableBrowse ?? {}}
                onBrowse={(next) => onNavigate({ tableId: null, tableBrowse: next })}
              />
            </div>
          )}

          {activeActivity === 'files' && (
            <div className="flex-1 flex flex-col overflow-hidden bg-card">
              <FilesView navigation={navigation} onNavigate={onNavigate} onViewChange={onViewChange} />
            </div>
          )}

          {activeActivity === 'slides' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <SlidesView />
            </div>
          )}


          {(activeActivity === 'team' || activeActivity === 'workload') && (
            <div className="flex-1 flex flex-col overflow-hidden bg-card">
              <PeopleView workerId={navigation.workerId} unitId={navigation.unitId} onNavigate={onNavigate} onViewChange={onViewChange} />
            </div>
          )}

          {/* The AI on a screen of its own — the same conversation as the pop-up. */}
          {activeActivity === 'ai' && <ClaywareCopilotPanel variant="page" open onOpenChange={() => {}} subject={aiSubject} onMinimize={onMinimizeAi} />}

          {activeActivity === 'profile' && <ProfileView onOpenSettings={onOpenSettings} onNavigate={onNavigate} onViewChange={onViewChange} />}

          {activeActivity === 'settings' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <SettingsView />
            </div>
          )}
      </div>
    </main>
  );
}
