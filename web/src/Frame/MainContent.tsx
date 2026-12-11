'use client';

import { ClaywareCopilotPanel } from '@/AIP/ai/ClaywareCopilotPanel';
import type { CopilotSubject } from '@/AIP/ai/useClaywareCopilot';
import dynamic from 'next/dynamic';
import type { NavigationState } from '@/types/navigation';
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
const StrategyCreateDialog = dynamic(() => import('@/ActivitySpace/strategy/initiative/StrategyShell').then(m => m.StrategyCreateDialog), { ssr: false });
const VisionView = dynamic(() => import('@/ActivitySpace/strategy/vision/VisionView').then(m => m.VisionView), { ssr: false, loading: viewLoading });
const PeopleView = dynamic(() => import('@/ActivitySpace/people/PeopleView').then(m => m.PeopleView), { ssr: false, loading: viewLoading });
const NotebookSurface = dynamic(() => import('@/ActivitySpace/artifacts/notebook/NotebookSurface').then(m => m.NotebookSurface), { ssr: false, loading: viewLoading });
const ElementScreen = dynamic(() => import('@/ActivitySpace/execution/element/ElementScreen').then(m => m.ElementScreen), { ssr: false, loading: viewLoading });
const ObjectScreen = dynamic(() => import('@/ActivitySpace/execution/object/ObjectScreen').then(m => m.ObjectScreen), { ssr: false, loading: viewLoading });
const TableView = dynamic(() => import('@/ActivitySpace/table').then(m => m.TableView), { ssr: false, loading: viewLoading });
const FilesView = dynamic(() => import('@/ActivitySpace/artifacts').then(m => m.FilesView), { ssr: false, loading: viewLoading });
const SlidesView = dynamic(() => import('@/ActivitySpace/artifacts/slides').then(m => m.SlidesView), { ssr: false, loading: viewLoading });
const VisionListView = dynamic(() => import('@/ActivitySpace/strategy/lists/ActivityListViews').then(m => m.VisionListView), { ssr: false, loading: viewLoading });
const PortfolioListView = dynamic(() => import('@/ActivitySpace/strategy/lists/ActivityListViews').then(m => m.PortfolioListView), { ssr: false, loading: viewLoading });
const ObjectListView = dynamic(() => import('@/ActivitySpace/strategy/lists/ActivityListViews').then(m => m.ObjectListView), { ssr: false, loading: viewLoading });
const ElementListView = dynamic(() => import('@/ActivitySpace/strategy/lists/ActivityListViews').then(m => m.ElementListView), { ssr: false, loading: viewLoading });
const ProfileView = dynamic(() => import('@/ActivitySpace/home/ProfileView').then(m => m.ProfileView), { ssr: false, loading: viewLoading });
const SustainmentConsole = dynamic(() => import('@/ActivitySpace/sustainment/console/SustainmentConsole').then(m => m.SustainmentConsole), { ssr: false, loading: viewLoading });
const SustainmentView = dynamic(() => import('@/ActivitySpace/sustainment/SustainmentView').then(m => m.SustainmentView), { ssr: false, loading: viewLoading });
const SettingsView = dynamic(() => import('@/Function/settings/SettingsView').then(m => m.SettingsView), { ssr: false, loading: viewLoading });


interface MainContentProps {
  activeActivity: string;
  navigation: NavigationState;
  onNavigate: (nav: Partial<NavigationState>) => void;
  onViewChange?: (view: string) => void;
  /** Open a screen and what it shows in this tab, as one step of its history. */
  onOpenHere?: (view: string, nav?: Partial<NavigationState>) => void;
  onRefresh?: () => void;
  pendingNewNote?: number;
  onNewNoteHandled?: () => void;
  /** The AI screen's shrink button: back to the pop-up. */
  onMinimizeAi?: () => void;
  /** The AI screen's subject — the same one the pop-up carries (the
   *  open, or last open, Portfolio): context for a send, never powers. */
  aiSubject?: CopilotSubject;
}

export function MainContent({ activeActivity, navigation, onNavigate, onViewChange, onOpenHere, onRefresh, pendingNewNote, onNewNoteHandled, onMinimizeAi, aiSubject }: MainContentProps) {
  const notebookVisible = activeActivity === 'note';
  const openHere = (view: string, nav: Partial<NavigationState>) => {
    if (onOpenHere) onOpenHere(view, nav);
    else { onNavigate(nav); onViewChange?.(view); }
  };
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
          />}


          {activeActivity === 'inbox' && (
            <div className="flex-1 overflow-hidden bg-card">
              <InboxView onNavigate={onNavigate} onViewChange={onViewChange} />
            </div>
          )}

          {activeActivity === 'sustainment' && (
            <SustainmentView sustainmentId={navigation.sustainmentId ?? null}
              functionId={navigation.sustainmentFunctionId ?? null}
              screen={navigation.sustainmentScreen ?? null} recordId={navigation.sustainmentRecordId ?? null}
              onGo={(place) => onNavigate({ sustainmentFunctionId: place.functionId, sustainmentScreen: place.screen ?? null, sustainmentRecordId: place.recordId ?? null })}
              onAddFunction={() => { onNavigate({ sustainmentFunctionId: null, sustainmentScreen: null, sustainmentRecordId: null, sustainmentAddFunction: true }); onViewChange?.('sustainment-console'); }} />
          )}

          {activeActivity === 'sustainment-console' && (
            <SustainmentConsole key={navigation.sustainmentId ?? 'new'} sustainmentId={navigation.sustainmentId ?? null}
              startAdding={!!navigation.sustainmentAddFunction}
              onStarted={() => onNavigate({ sustainmentAddFunction: false })}
              onSelectSustainment={(id) => onNavigate({ sustainmentId: id, sustainmentFunctionId: null, sustainmentScreen: null, sustainmentRecordId: null, sustainmentAddFunction: false })}
              onOpenFunction={(sid, fid) => { onNavigate({ sustainmentId: sid, sustainmentFunctionId: fid, sustainmentScreen: 'definition', sustainmentRecordId: null, sustainmentAddFunction: false }); onViewChange?.('sustainment'); }} />
          )}

          {/* Your Activity: the Space's Visions, Portfolios, Objects and
              Elements as lists; a row opens its page here. */}
          {activeActivity === 'vision-list' && <div className="flex-1 overflow-hidden bg-card"><VisionListView onOpen={openHere} /></div>}
          {activeActivity === 'portfolio-list' && <div className="flex-1 overflow-hidden bg-card"><PortfolioListView onOpen={openHere} /></div>}
          {activeActivity === 'object-list' && <div className="flex-1 overflow-hidden bg-card"><ObjectListView onOpen={openHere} /></div>}
          {activeActivity === 'element-list' && <div className="flex-1 flex flex-col overflow-hidden bg-card"><ElementListView onOpen={openHere} /></div>}

          {activeActivity === 'vision' && (
            <div className="flex-1 overflow-hidden bg-card">
              <VisionView visionId={navigation.visionId ?? null}
                onOpenPortfolio={(id, visionId) => { if (onOpenHere) onOpenHere('strategy', { strategyId: id, visionId }); else { onNavigate({ strategyId: id, visionId }); onViewChange?.('strategy'); } }}
                onAddPortfolio={(visionId) => onNavigate({ visionId, strategyCreate: true })} />
            </div>
          )}

          {activeActivity === 'strategy' && navigation.strategyId && (
            <div className="flex-1 overflow-hidden bg-card">
              <StrategyShell
                onOpenVision={(visionId) => { onNavigate({ strategyId: null, visionId }); onViewChange?.('vision'); }}
                activeStrategyId={navigation.strategyId}
                onSelectStrategy={(id) => onNavigate({ strategyId: id })}
                onOpenObject={(objectId) => {
                  onNavigate({ objectId });
                  onViewChange?.('objects');
                }}
              />
            </div>
          )}

          {activeActivity === 'element' && navigation.elementId && (
            <div className="flex-1 flex flex-col overflow-hidden bg-card">
              <ElementScreen
                elementId={navigation.elementId}
                onRefresh={onRefresh}
                onOpenObject={(objectId) => { onViewChange?.('objects'); onNavigate({ objectId }); }}
                onOpenPortfolio={(strategyId) => { onNavigate({ strategyId }); onViewChange?.('strategy'); }}
                onBack={(objectId) => {
                  // Back puts the screen open before ⌘K back; opened from a
                  // link, it goes to the Element's Object.
                  const back = navigation.elementReturn;
                  onNavigate({ elementId: null, elementReturn: null });
                  if (!back || back.view === 'element') {
                    onViewChange?.(objectId ? 'objects' : 'vision');
                    if (objectId) onNavigate({ objectId });
                    return;
                  }
                  onNavigate({ strategyId: back.strategyId ?? null, visionId: back.visionId ?? null });
                  onNavigate({ objectId: back.objectId });
                  onViewChange?.(back.view);
                }}
              />
            </div>
          )}

          {activeActivity === 'objects' && navigation.objectId && (
            <ObjectScreen
              navigation={navigation}
              onNavigate={onNavigate}
              onRefresh={onRefresh}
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

          {activeActivity === 'profile' && <ProfileView tab={navigation.profileTab ?? null} onNavigate={onNavigate} onViewChange={onViewChange} />}

          {/* Over whatever is open: the "+" and a Vision's page both ask for it. */}
          {navigation.strategyCreate && (
            <StrategyCreateDialog
              visionId={navigation.visionId ?? undefined}
              onClose={() => onNavigate({ strategyCreate: null })}
              onCreated={(id) => {
                onNavigate({ strategyCreate: null });
                if (onOpenHere) onOpenHere('strategy', { strategyId: id, strategyCreate: null });
                else { onNavigate({ strategyId: id }); onViewChange?.('strategy'); }
              }} />
          )}

          {activeActivity === 'settings' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <SettingsView />
            </div>
          )}
      </div>
    </main>
  );
}
