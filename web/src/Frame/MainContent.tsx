'use client';

import { ClaywareCopilotPanel } from '@/AIP/ai/ClaywareCopilotPanel';
import { ThreadView } from '@/ActivitySpace/action/chat/ThreadView';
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
const InboxView = dynamic(() => import('@/ActivitySpace/action/inbox/InboxView').then(m => m.InboxView), { ssr: false, loading: viewLoading });
const PortfolioShell = dynamic(() => import('@/ActivitySpace/work/portfolio/PortfolioShell').then(m => m.PortfolioShell), { ssr: false, loading: viewLoading });
const PortfolioCreateDialog = dynamic(() => import('@/ActivitySpace/work/portfolio/PortfolioShell').then(m => m.PortfolioCreateDialog), { ssr: false });
const VisionView = dynamic(() => import('@/ActivitySpace/work/vision/VisionView').then(m => m.VisionView), { ssr: false, loading: viewLoading });
const PeopleView = dynamic(() => import('@/ActivitySpace/work/people/PeopleView').then(m => m.PeopleView), { ssr: false, loading: viewLoading });
const NotebookSurface = dynamic(() => import('@/ActivitySpace/work/artifacts/notebook/NotebookSurface').then(m => m.NotebookSurface), { ssr: false, loading: viewLoading });
const ElementScreen = dynamic(() => import('@/ActivitySpace/work/element/ElementScreen').then(m => m.ElementScreen), { ssr: false, loading: viewLoading });
const ObjectScreen = dynamic(() => import('@/ActivitySpace/work/object/ObjectScreen').then(m => m.ObjectScreen), { ssr: false, loading: viewLoading });
const TableView = dynamic(() => import('@/ActivitySpace/work/table').then(m => m.TableView), { ssr: false, loading: viewLoading });
const FilesView = dynamic(() => import('@/ActivitySpace/work/artifacts').then(m => m.FilesView), { ssr: false, loading: viewLoading });
const SlidesView = dynamic(() => import('@/ActivitySpace/work/artifacts/slides').then(m => m.SlidesView), { ssr: false, loading: viewLoading });
const PortfolioListView = dynamic(() => import('@/ActivitySpace/work/vision/lists/ActivityListViews').then(m => m.PortfolioListView), { ssr: false, loading: viewLoading });
const ObjectListView = dynamic(() => import('@/ActivitySpace/work/vision/lists/ActivityListViews').then(m => m.ObjectListView), { ssr: false, loading: viewLoading });
const ElementListView = dynamic(() => import('@/ActivitySpace/work/vision/lists/ActivityListViews').then(m => m.ElementListView), { ssr: false, loading: viewLoading });
const ProfileView = dynamic(() => import('@/ActivitySpace/work/profile/ProfileView').then(m => m.ProfileView), { ssr: false, loading: viewLoading });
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
              onOpenSustainment={(id) => { onNavigate({ sustainmentId: id, sustainmentFunctionId: null, sustainmentScreen: null, sustainmentRecordId: null, sustainmentAddFunction: false }); onViewChange?.('sustainment'); }}
              onOpenFunction={(sid, fid) => { onNavigate({ sustainmentId: sid, sustainmentFunctionId: fid, sustainmentScreen: 'definition', sustainmentRecordId: null, sustainmentAddFunction: false }); onViewChange?.('sustainment'); }} />
          )}

          {/* A Vision's Portfolios, Objects and Elements as lists (under its
              name in the sidebar); a row opens its page here. */}
          {activeActivity === 'portfolio-list' && <div className="flex-1 overflow-hidden bg-card"><PortfolioListView visionId={navigation.visionId ?? null} onOpen={openHere} /></div>}
          {activeActivity === 'object-list' && <div className="flex-1 overflow-hidden bg-card"><ObjectListView visionId={navigation.visionId ?? null} onOpen={openHere} /></div>}
          {activeActivity === 'element-list' && <div className="flex-1 flex flex-col overflow-hidden bg-card"><ElementListView visionId={navigation.visionId ?? null} onOpen={openHere} /></div>}

          {activeActivity === 'vision' && (
            <div className="flex-1 overflow-hidden bg-card">
              <VisionView visionId={navigation.visionId ?? null} />
            </div>
          )}

          {activeActivity === 'portfolio' && navigation.portfolioId && (
            <div className="flex-1 overflow-hidden bg-card">
              <PortfolioShell
                onOpenVision={(visionId) => { onNavigate({ portfolioId: null, visionId }); onViewChange?.('vision'); }}
                onOpenPortfolioList={(visionId) => openHere('portfolio-list', { visionId })}
                activePortfolioId={navigation.portfolioId}
                onSelectPortfolio={(id) => onNavigate({ portfolioId: id })}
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
                onOpenPortfolio={(portfolioId) => { onNavigate({ portfolioId }); onViewChange?.('portfolio'); }}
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
                  onNavigate({ portfolioId: back.portfolioId ?? null, visionId: back.visionId ?? null });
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

          {/* Chat: a conversation with a person or a group, or an Agent's — the
              same one as the pop-up's. */}
          {activeActivity === 'ai' && navigation.chatThreadId && (
            <ThreadView key={navigation.chatThreadId} threadId={navigation.chatThreadId} onLeft={() => onNavigate({ chatThreadId: null })} />
          )}
          {activeActivity === 'ai' && !navigation.chatThreadId && <ClaywareCopilotPanel variant="page" open onOpenChange={() => {}} subject={aiSubject} onMinimize={onMinimizeAi} />}

          {activeActivity === 'profile' && <ProfileView tab={navigation.profileTab ?? null} onNavigate={onNavigate} onViewChange={onViewChange} />}

          {/* Over whatever is open: the "+" and a Vision's page both ask for it. */}
          {navigation.portfolioCreate && (
            <PortfolioCreateDialog
              visionId={navigation.visionId ?? undefined}
              onClose={() => onNavigate({ portfolioCreate: null })}
              onCreated={(id) => {
                onNavigate({ portfolioCreate: null });
                if (onOpenHere) onOpenHere('portfolio', { portfolioId: id, portfolioCreate: null });
                else { onNavigate({ portfolioId: id }); onViewChange?.('portfolio'); }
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
