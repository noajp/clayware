'use client';

import { useMemo, useRef, useState } from 'react';
import { openWants, withWants, type MemberWants } from './memberWants';

const NO_WANTS: MemberWants = new Map();

/**
 * A Portfolio's members (its Objects, the Portfolios in it) that a tick adds
 * or takes out at once. Each tick is its own write, so a refused one goes
 * back alone.
 */
export function useOptimisticMembers(ownerId: string, actual: readonly string[]) {
  const [state, setState] = useState<{ ownerId: string; wants: MemberWants }>({ ownerId, wants: NO_WANTS });
  const wants = state.ownerId === ownerId ? openWants(actual, state.wants) : NO_WANTS;
  if (state.ownerId !== ownerId || wants !== state.wants) setState({ ownerId, wants });

  const edit = (change: (wants: Map<string, boolean>) => void) => setState((prev) => {
    if (prev.ownerId !== ownerId) return prev;
    const next = new Map(prev.wants);
    change(next);
    return { ownerId, wants: next };
  });
  // One write at a time, in the order ticked: ticking and clearing the same
  // one quickly ends as it was left.
  const last = useRef<Promise<void>>(Promise.resolve());
  const change = async (id: string, want: boolean, write: () => Promise<void>) => {
    edit((wants) => wants.set(id, want));
    const mine = last.current.then(write);
    last.current = mine.catch(() => undefined);
    try {
      await mine;
    } catch (e) {
      edit((wants) => { if (wants.get(id) === want) wants.delete(id); });
      throw e;
    }
  };
  return { ids: useMemo(() => withWants(actual, wants), [actual, wants]), change };
}
