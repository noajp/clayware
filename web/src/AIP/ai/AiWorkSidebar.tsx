'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useAuthContext } from '@/providers/AuthProvider';
import { useClayRequests } from '@/hooks/clayRequestData';
import { fetchWorkElements } from '@/hooks/aiWorkData';
import { ElementStatusMark, useElementStatusName } from '@/Function/shared/ElementStatusMark';
import { SidebarRow } from '@/Function/shared/SidebarRow';
import { PanelGroup } from '@/Function/shared/PanelLayout';
import { openInApp } from '@/Function/shared/appNavigation';
import { unfiledRequests, workElementIds, workTree, type WorkNode } from './aiWorkModel';

// Work beside the conversation (Takanori, 2026-12-17): Chat is where
// you ask, this is where the work stands — the existing Status marks,
// the state in words, and the hierarchy, a big job with what it was
// broken into hanging under it. It reads the same requests the Inbox
// reads, and the Elements those requests ran on or made, children
// a few levels down. No work asked for, no group.

function Node({ node, depth }: { node: WorkNode; depth: number }) {
  const statusName = useElementStatusName();
  const e = node.element;
  return (
    <div style={depth ? { marginLeft: 14 } : undefined}
      className={depth ? 'border-l border-[var(--border-subtle)] pl-1' : undefined}>
      <SidebarRow size="sm"
        icon={<ElementStatusMark status={e.status} statusId={e.status_id} progress={e.progress ?? 0} size={15} />}
        title={`${e.title} · ${statusName(e)}`}
        onClick={() => openInApp('element', { elementId: e.id, objectId: e.object_id })}>
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate">{e.title}</span>
          <span className="shrink-0 text-[10px] text-muted-foreground">{statusName(e)}</span>
        </span>
      </SidebarRow>
      {node.children.map((c) => <Node key={c.element.id} node={c} depth={depth + 1} />)}
    </div>
  );
}

export function AiWorkSidebar() {
  const { t } = useI18n();
  const { user } = useAuthContext();
  const { requests } = useClayRequests(user?.id ?? null);
  const [open, setOpen] = useState(true);
  const rootIds = workElementIds(requests).slice(0, 30);
  const { data: elements } = useQuery({
    queryKey: ['ai-sidebar-work', rootIds.join(',')],
    enabled: rootIds.length > 0,
    queryFn: () => fetchWorkElements(rootIds),
    staleTime: 10_000,
    // Element changes arrive on the user's realtime channel and are
    // patched into this cache from rows the ping already read
    // (userStream.ts), and a new root arrives with the requests read
    // above — so this tree is re-read only as a slow fallback while
    // work is in motion, in case the channel is down, and not at all
    // at rest. Each read is up to four queries; on a small database
    // that is not a thing to do every ten seconds per open Chat.
    refetchInterval: requests.some((r) => r.state === 'working' || r.state === 'waiting') ? 30_000 : false,
  });
  const unfiled = unfiledRequests(requests);
  const tree = workTree(rootIds, elements ?? []);
  if (!tree.length && !unfiled.length) return null;
  return (
    <PanelGroup title={t('Work')} open={open} onToggle={() => setOpen((v) => !v)}>
      {unfiled.map((r) => (
        <SidebarRow key={r.key} size="sm"
          icon={<ElementStatusMark status={r.state === 'waiting' ? 'review' : 'in_progress'} statusId={null} size={15} />}
          title={r.asked}>
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate">{r.asked}</span>
            <span className="shrink-0 text-[10px] text-muted-foreground">
              {t(r.state === 'waiting' ? 'Waiting for you' : 'Working')}
            </span>
          </span>
        </SidebarRow>
      ))}
      {tree.map((n) => <Node key={n.element.id} node={n} depth={0} />)}
    </PanelGroup>
  );
}
