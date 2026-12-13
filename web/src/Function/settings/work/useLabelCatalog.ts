'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { updateElement } from '@/hooks/useSupabase';
import { fetchLabelUsage } from '@/hooks/labelUsageData';
import { mergeSpaceSetting, useSpaceSettings } from '@/hooks/spaceSettingsData';
import { translate } from '@/Function/i18n/I18nProvider';
import { hydrateLabelColors } from '@/Function/shared/labelColor';
import {
  buildLabelCatalog,
  diffColorPatch,
  planLabelRemove,
  planLabelRename,
  removeLabelColor,
  renameLabelColor,
  renameTouchedColorKeys,
  restoreColorKeys,
  type LabelColors,
  type LabelUsageRow,
  type LabelWrite,
} from './labelCatalog';
import { settingsErrorMessage } from '@/Function/settings/spaceCatalog';

// Settings › Labels reads and writes the two halves of the Space's label
// catalogue: space_settings.label_colors (name → palette key) and every
// Element's `labels` array. Neither half is a row of its own, so a rename is N
// Element updates plus a jsonb patch, and the page has to be honest about the
// window in between.
//
// Two rules keep the writes safe:
//
//   Every colour write names only the keys it touched (`diffColorPatch` +
//   `mergeSpaceSetting`) and applies them as an atomic database-side merge,
//   never a whole-map replace. This page is not the only writer of
//   `label_colors` — an Element's detail panel can pick a colour for an
//   unrelated label at any time — so asserting an opinion about the whole map
//   here would silently undo whatever that other writer just did. One write
//   chain queues behind the previous write so this page's own picks land in
//   order.
//
//   Rename and delete lock the page. They rewrite Elements, and a second
//   rewrite queued behind the first would have to reason about the first's
//   partial failure. Colour picks stay unlocked — they touch only the map.

const ELEMENT_WRITES_IN_FLIGHT = 4;
const EMPTY_ROWS: LabelUsageRow[] = [];

interface RunLimitedResult {
  /** Indices into `tasks` whose call threw. */
  failedIndices: number[];
  /** The first error seen, for the caller to surface. */
  firstError: unknown;
}

/**
 * Run every task in `tasks` with at most `limit` in flight, to completion.
 * A task's failure does not stop or cancel the others: with several already
 * in flight when one fails, "stop dispatching new ones" still lets the rest
 * commit their writes — the caller needs to know exactly which ones did and
 * didn't persist, not just "something failed somewhere."
 */
async function runLimited(
  tasks: readonly (() => Promise<unknown>)[],
  limit: number,
): Promise<RunLimitedResult> {
  let next = 0;
  const failedIndices: number[] = [];
  let firstError: unknown;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      try {
        await tasks[index]();
      } catch (e) {
        failedIndices.push(index);
        if (firstError === undefined) firstError = e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return { failedIndices, firstError };
}

/** The colour map across a change. */
interface ColorChange {
  before: LabelColors;
  after: LabelColors;
  touchedKeys: string[];
}

export function useLabelCatalog() {
  const { spaceId, settings, canEdit, loading, error: loadError } = useSpaceSettings();
  const qc = useQueryClient();
  const usageKey = useMemo(() => ['label-usage', spaceId], [spaceId]);
  const usage = useQuery({ queryKey: usageKey, enabled: !!spaceId, queryFn: () => fetchLabelUsage(spaceId!), staleTime: 0 });
  // The colour map this page has edited. From the first edit on, the page's
  // own copy is the truth: the settings refetch after every save, and a
  // refetch that landed between two queued picks would otherwise paint the
  // older value back over the newer one.
  const [edited, setEdited] = useState<{ spaceId: string; colors: LabelColors } | null>(null);
  // The same map, readable from inside a queued write without a stale closure.
  const editedRef = useRef<{ spaceId: string; colors: LabelColors } | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const [busy, setBusyState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const rows = usage.data ?? EMPTY_ROWS;
  const loaded = !!usage.data;
  const shown = edited && edited.spaceId === spaceId ? edited.colors : settings.label_colors;
  const entries = useMemo(() => buildLabelCatalog(rows, shown), [rows, shown]);

  const fail = (message: string | null) => { if (message && mountedRef.current) setError(message); };
  const setBusy = (next: boolean) => { if (mountedRef.current) setBusyState(next); };

  const currentColors = (): LabelColors =>
    (editedRef.current && editedRef.current.spaceId === spaceId ? editedRef.current.colors : settings.label_colors);

  const putColors = (next: LabelColors) => {
    if (!spaceId) return;
    editedRef.current = { spaceId, colors: next };
    hydrateLabelColors(spaceId, next);
    if (mountedRef.current) setEdited({ spaceId, colors: next });
  };

  const putRows = (writes: readonly LabelWrite[]) => {
    const byId = new Map(writes.map((w) => [w.id, w.labels]));
    qc.setQueryData<LabelUsageRow[]>(usageKey, (prev) =>
      prev?.map((r) => (byId.has(r.id) ? { ...r, labels: byId.get(r.id)! } : r)));
  };

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    // Every task settles itself (rollback + error), so the chain never rejects;
    // the second handler is belt-and-braces against one that throws anyway.
    const next = queueRef.current.then(task, task);
    queueRef.current = next;
    return next;
  };

  const restoreColors = (c: ColorChange) => {
    const now = currentColors();
    const untouchedSince = c.touchedKeys.filter((k) => now[k] === c.after[k]);
    putColors(restoreColorKeys(now, c.before, untouchedSince));
  };

  /** Write only the keys an operation touched — never the whole map — and put
   *  them back when that is refused, unless a later pick has moved that label
   *  on since. */
  const saveColors = async (change: ColorChange) => {
    if (!spaceId) return;
    try {
      await mergeSpaceSetting(spaceId, 'label_colors', diffColorPatch(currentColors(), change.touchedKeys));
    } catch (e) {
      restoreColors(change);
      fail(settingsErrorMessage(e));
    }
  };

  /** Pick a colour for a label; also how a label is created ahead of any Element using it. */
  const setColor = (name: string, colorKey: string): Promise<void> => {
    const before = currentColors();
    const change: ColorChange = { before, after: { ...before, [name]: colorKey }, touchedKeys: [name] };
    putColors(change.after);
    setError(null);
    return enqueue(() => saveColors(change));
  };

  /**
   * Elements first, colours second.
   *
   * A partial failure (some Element writes commit, others don't — the writes
   * run to completion at up to `ELEMENT_WRITES_IN_FLIGHT` concurrently, so an
   * early failure does not stop the ones already in flight from persisting)
   * must not revert every touched row's local state: the rows that DID
   * persist have to keep showing what the DB now has, or the page and the
   * database silently disagree until a reload. Only the rows whose write
   * actually failed revert. The colour write is skipped whenever any Element
   * write failed — with some Elements still carrying the old name, `from`'s
   * colour is still in use and dropping it would leave those un-renamed rows
   * colourless.
   */
  const rewrite = (writes: readonly LabelWrite[], change: ColorChange): Promise<void> => {
    const labelsBefore = new Map(rows.map((r) => [r.id, r.labels]));
    putRows(writes);
    putColors(change.after);
    setError(null);
    setBusy(true);
    return enqueue(async () => {
      try {
        const { failedIndices, firstError } = await runLimited(
          writes.map((w) => () => updateElement(w.id, { labels: w.labels })),
          ELEMENT_WRITES_IN_FLIGHT,
        );
        if (failedIndices.length > 0) {
          putRows(failedIndices.map((i) => ({ id: writes[i].id, labels: labelsBefore.get(writes[i].id) ?? [] })));
          restoreColors(change);
          fail(translate('Changed {done} of {total} Elements. The rest were left as they were: {error}', {
            done: writes.length - failedIndices.length, total: writes.length, error: settingsErrorMessage(firstError),
          }));
          return;
        }
        await saveColors(change);
      } finally {
        setBusy(false);
      }
    });
  };

  const rename = (from: string, to: string): Promise<void> => {
    if (!loaded || busy || from === to || !canEdit) return Promise.resolve();
    const before = currentColors();
    return rewrite(planLabelRename(rows, from, to), {
      before, after: renameLabelColor(before, from, to), touchedKeys: renameTouchedColorKeys(before, from, to),
    });
  };

  const remove = (name: string): Promise<void> => {
    if (!loaded || busy || !canEdit) return Promise.resolve();
    const before = currentColors();
    return rewrite(planLabelRemove(rows, name), { before, after: removeLabelColor(before, name), touchedKeys: [name] });
  };

  return {
    entries, loaded, loading, canEdit, error, busy, setColor, rename, remove,
    loadError: loadError ?? (usage.error as Error | null),
  };
}
