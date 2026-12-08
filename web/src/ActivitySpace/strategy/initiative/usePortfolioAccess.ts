'use client';

import { useCallback, useMemo } from 'react';
import { useSpaceRole } from '@/Function/space/data';
import { canEditInitiative, managesInitiative, type PortfolioReach } from '@/Function/strategy/initiativeAccess';
import { useStrategies } from '@/hooks/strategyData';
import { useMyStrategyRoles } from '@/hooks/useMyMemberships';
import { useMyVisionRoles } from '@/hooks/visionData';
import { useCurrentUserId } from '@/providers/authContext';

interface PortfolioRef {
  id: string;
  created_by: string | null;
  activity_space_id?: string | null;
  vision_id?: string | null;
}

/** What the viewer may do with Portfolios of one Space: edit (creator,
 *  members and up, who manages it), manage (invite, change roles) and delete
 *  (creator, who manages it). */
export function usePortfolioAccess(spaceId: string | null | undefined) {
  const userId = useCurrentUserId();
  const ownsItsSpace = useSpaceRole(spaceId ?? null) === 'owner';
  const { data: roles } = useMyStrategyRoles(userId);
  const visionRoles = useMyVisionRoles();
  const reach = useCallback((p: PortfolioRef): PortfolioReach => ({
    role: roles?.get(p.id) ?? null,
    visionRole: p.vision_id ? visionRoles.get(p.vision_id) ?? null : null,
  }), [roles, visionRoles]);
  return useMemo(() => ({
    canEdit: (p: PortfolioRef) => canEditInitiative(userId, p.created_by, ownsItsSpace, reach(p)),
    manages: (p: PortfolioRef) => managesInitiative(userId, ownsItsSpace, reach(p)),
    canDelete: (p: PortfolioRef) => (!!userId && p.created_by === userId) || managesInitiative(userId, ownsItsSpace, reach(p)),
  }), [userId, ownsItsSpace, reach]);
}

/** The Portfolios one is nested in, nearest first, each once. */
export function usePortfolioAncestors(parentIds: readonly string[]): { id: string; name: string }[] {
  const { data: strategies } = useStrategies();
  return useMemo(() => {
    const byId = new Map(strategies.map((s) => [s.id, s]));
    const out: { id: string; name: string }[] = [];
    const seen = new Set<string>();
    for (let level = [...parentIds]; level.length;) {
      const next: string[] = [];
      for (const id of level) {
        const s = byId.get(id);
        if (!s || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, name: s.name });
        next.push(...s.parentIds);
      }
      level = next;
    }
    return out;
  }, [strategies, parentIds]);
}
