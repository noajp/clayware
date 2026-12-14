'use client';

import { useCallback, useRef } from 'react';
import { createIntent, usePortfolioIntentBundle, type IntentBundle } from '@/hooks/useSupabase';
import { usePortfolioScope, type PortfolioScope } from '@/hooks/usePortfolioScope';
import { useCurrentUserId } from '@/providers/authContext';
import { useSpaceRole } from '@/Function/space/data';
import { canEditPortfolio } from '@/Function/portfolio/portfolioAccess';
import { useMyPortfolioRoles } from '@/hooks/useMyMemberships';
import { useMyVisionRoles } from '@/hooks/visionData';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/Function/i18n/I18nProvider';

// =============================================================
// One read, one root, for every section hanging off a Portfolio's Intent.
//
// The root Intent is why this is shared and not duplicated. `intents` carries a
// partial unique index allowing exactly one parent-less row per Portfolio, and
// both the decisions and the assumptions surface create children under it. Two
// sections each memoising their own creation would each insert on first use,
// and whichever landed second would lose to the index — on a Portfolio that has
// never recorded anything, which is every Portfolio the first time.
//
// The bundle is shared for the ordinary reason: it is eight queries, and asking
// for them twice on one page buys nothing.
// =============================================================

export interface PortfolioIntentState {
  portfolioId: string;
  data: IntentBundle | null;
  error: Error | null;
  refetch: () => void;
  /** The Portfolio's root Intent id, creating it on first use. */
  ensureRoot: () => Promise<string>;
  scope: PortfolioScope;
  /** Set when the scope could not be read. An empty scope and a failed read
   *  look identical to a picker, and only one of them means "nothing to link". */
  scopeError: Error | null;
  /** Whether this viewer may write intents here — the Portfolio's owner.
   *  Reading follows the Portfolio (ADR 0022); writing does not, and every
   *  composer reads this one answer instead of finding out from a refusal. */
  canEdit: boolean;
  /** Why a composer is locked, or null when it is not. Empty while the owner
   *  is still being looked up — a "owner only" notice shown to the owner for
   *  a frame is a small lie, and a lookup that failed is not a refusal. */
  lockReason: string | null;
}

export function usePortfolioIntent(portfolioId: string, portfolioName: string, createdBy?: string | null): PortfolioIntentState {
  const userId = useCurrentUserId();
  const { t } = useI18n();
  // A surface that already holds the Portfolio row passes its owner; a
  // widget that only knows the id asks once. Until either answers, nobody
  // can write — a composer that appears and then locks reads as a flicker,
  // but one that opens and then refuses reads as a broken promise.
  // The Space comes from the row too: an owner of the Portfolio's Space
  // edits it as well as its creator.
  const owner = useQuery({
    queryKey: ['strategy-owner', portfolioId],
    enabled: !!portfolioId,
    staleTime: 60_000,
    queryFn: async (): Promise<{ createdBy: string | null; spaceId: string | null; visionId: string | null }> => {
      const { data, error } = await supabase.from('portfolios').select('created_by, activity_space_id, vision_id').eq('id', portfolioId).maybeSingle();
      if (error) throw error;
      return {
        createdBy: (data?.created_by as string | null) ?? null,
        spaceId: (data?.activity_space_id as string | null) ?? null,
        visionId: (data?.vision_id as string | null) ?? null,
      };
    },
  });
  const ownsItsSpace = useSpaceRole(owner.data?.spaceId ?? null) === 'owner';
  // Its members (through the Portfolios it is in too) and its Vision's admins edit it as well.
  const { data: portfolioRoles } = useMyPortfolioRoles(userId);
  const visionRoles = useMyVisionRoles();
  const reach = {
    role: portfolioRoles?.get(portfolioId) ?? null,
    visionRole: owner.data?.visionId ? visionRoles.get(owner.data.visionId) ?? null : null,
  };
  const resolvedOwner = createdBy === undefined ? owner.data?.createdBy : createdBy;
  const canEdit = resolvedOwner !== undefined && canEditPortfolio(userId, resolvedOwner, ownsItsSpace, reach);
  const lockReason = canEdit
    ? null
    : owner.isError
      ? t("Could not tell who owns this Portfolio — reload to try again")
      : resolvedOwner === undefined
        ? null
        : t("Only the Portfolio's owner can change its intent");
  const { data, error, refetch } = usePortfolioIntentBundle(portfolioId);
  const { scope, error: scopeError } = usePortfolioScope(portfolioId);

  // The in-flight creation, held so two quick submits share one insert rather
  // than racing the unique index. Cleared on failure so a retry can start over.
  const pending = useRef<Promise<string> | null>(null);
  const master = data?.master ?? null;

  const ensureRoot = useCallback(async () => {
    if (master) return master.id;
    if (!pending.current) {
      pending.current = createIntent({
        portfolio_id: portfolioId,
        parent_intent_id: null,
        kind: 'master',
        title: portfolioName,
        status: 'on_track',
        order_index: 0,
      })
        .then((intent) => intent.id)
        .catch((e) => {
          pending.current = null;
          throw e;
        });
    }
    return pending.current;
  }, [master, portfolioId, portfolioName]);

  return {
    portfolioId,
    data,
    error,
    refetch,
    ensureRoot,
    scope,
    scopeError,
    canEdit,
    lockReason,
  };
}
