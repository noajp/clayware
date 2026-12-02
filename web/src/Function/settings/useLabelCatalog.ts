'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchLabelUsageByDomain,
  mergeDomainLabelColors,
  updateElement,
} from '@/hooks/useSupabase';
import { translate } from '@/Function/i18n/I18nProvider';
import { notifyDomainsChanged } from '@/Function/space/domainsStore';
import { hydrateLabelColors, setLabelColorLocal } from '@/Function/shared/labelColor';
import {
  buildSpaceLabels,
  diffColorPatch,
  mergeLabelColors,
  planLabelRemove,
  planLabelRename,
  removeLabelColor,
  renameLabelColorTo,
  renameTouchedColorKeys,
  restoreColorKeys,
  uniqueRows,
  type LabelColors,
  type LabelUsageRow,
  type LabelWrite,
} from './labelCatalog';
import { settingsErrorMessage, writeEach, writeProblem } from './spaceCatalog';
import { useSpaceSettingDomains } from './useSpaceSettingDomains';

// Settings › Labels reads and writes the two halves of the Space's label
// catalogue: every `domains.label_colors` (name → palette key) and every
// Element's `labels` array. Neither half is a row of its own, so a rename is N
// Element updates plus a jsonb patch per Domain, and the page has to be honest
// about the window in between.
//
// The list is one for the Space: the union of what the viewer can see, the
// first Domain in order deciding a colour two disagree on. A change goes to
// every Domain the viewer may write, and to the Elements in those; what is
// refused is put back here and named on the page.
//
// Two rules keep the writes safe:
//
//   Every colour write names only the keys it touched (`diffColorPatch` +
//   `mergeDomainLabelColors`, ELE_QLT-032) and applies them as an atomic
//   database-side merge, never a whole-map replace. This page is not the
//   only writer of `label_colors` — an Element's detail panel can pick a
//   colour for an unrelated label at any time — so asserting an opinion
//   about the whole map here would silently undo whatever that other
//   writer just did. One write chain queues behind the previous write so this
//   page's own picks land in order, but ordering within this page is no longer
//   what keeps another page's writes alive.
//
//   Rename and delete lock the page. They rewrite Elements, and a second
//   rewrite queued behind the first would have to reason about the first's
//   partial failure. Colour picks stay unlocked — they touch only the maps.

const ELEMENT_WRITES_IN_FLIGHT = 4;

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

/** One Domain's colour map across a rewrite. */
interface ColorChange {
  domainId: string;
  before: LabelColors;
  after: LabelColors;
  touchedKeys: string[];
}

export function useLabelCatalog() {
  const { domains, writable, reach, loading: domainsLoading, error: loadError } = useSpaceSettingDomains();
  const [usage, setUsage] = useState<Map<string, LabelUsageRow[]>>(new Map());
  // Colour maps this page has edited. From the first edit on, the page's own
  // copy is the truth for that Domain: the Domain list refetches after every
  // save (this page asks it to), and a refetch that landed between two queued
  // picks would otherwise paint the older value back over the newer one.
  const [colorOverrides, setColorOverrides] = useState<Map<string, LabelColors>>(new Map());
  // The same maps, readable from inside a queued write without a stale closure.
  const colorsRef = useRef(new Map<string, LabelColors>());
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const [busy, setBusyState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Usage rows for every Domain not fetched yet.
  useEffect(() => {
    const missing = domains.filter((d) => !usage.has(d.id)).map((d) => d.id);
    if (missing.length === 0) return;
    let cancelled = false;
    fetchLabelUsageByDomain(missing)
      .then((result) => {
        if (cancelled) return;
        setUsage((prev) => {
          const next = new Map(prev);
          for (const [id, rows] of result) next.set(id, rows);
          return next;
        });
      })
      .catch((e: unknown) => { if (!cancelled) setError(settingsErrorMessage(e)); });
    return () => { cancelled = true; };
  }, [domains, usage]);

  // Seed the chip catalogue for every Domain on the page, so a swatch here and
  // a chip on an Element show the same colour. Edited Domains already hydrate
  // themselves on each save.
  useEffect(() => {
    for (const d of domains) {
      if (!colorsRef.current.has(d.id)) hydrateLabelColors(d.id, d.label_colors ?? {});
    }
  }, [domains]);

  const loaded = domains.length > 0 && domains.every((d) => usage.has(d.id));
  const entries = useMemo(
    () => buildSpaceLabels(domains.map((d) => ({
      rows: usage.get(d.id) ?? [],
      colors: colorOverrides.get(d.id) ?? d.label_colors ?? {},
      writable: writable.includes(d),
    }))),
    [domains, writable, colorOverrides, usage],
  );

  const fail = (message: string | null) => { if (message && mountedRef.current) setError(message); };
  const setBusy = (next: boolean) => { if (mountedRef.current) setBusyState(next); };

  const currentColors = (domainId: string): LabelColors =>
    colorsRef.current.get(domainId) ?? domains.find((d) => d.id === domainId)?.label_colors ?? {};

  const putColors = (domainId: string, next: LabelColors) => {
    colorsRef.current.set(domainId, next);
    hydrateLabelColors(domainId, next);
    if (mountedRef.current) setColorOverrides((prev) => new Map(prev).set(domainId, next));
  };

  // An Element in two Domains is a row under each; both show its labels.
  const putRows = (writes: readonly LabelWrite[]) => {
    if (!mountedRef.current) return;
    const byId = new Map(writes.map((w) => [w.id, w.labels]));
    setUsage((prev) => new Map([...prev].map(([id, rows]) => [
      id,
      rows.some((r) => byId.has(r.id)) ? rows.map((r) => (byId.has(r.id) ? { ...r, labels: byId.get(r.id)! } : r)) : rows,
    ])));
  };

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    // Every task settles itself (rollback + error), so the chain never rejects;
    // the second handler is belt-and-braces against one that throws anyway.
    const next = queueRef.current.then(task, task);
    queueRef.current = next;
    return next;
  };

  const restoreColors = (c: ColorChange) => {
    const now = currentColors(c.domainId);
    const untouchedSince = c.touchedKeys.filter((k) => now[k] === c.after[k]);
    putColors(c.domainId, restoreColorKeys(now, c.before, untouchedSince));
  };

  /** Write only the keys an operation touched — never the whole map — in each
   *  Domain, and put back the ones that were refused, unless a later pick has
   *  moved that label on since. */
  const saveColors = async (changes: readonly ColorChange[]) => {
    const result = await writeEach(changes, (c) =>
      mergeDomainLabelColors(c.domainId, diffColorPatch(currentColors(c.domainId), c.touchedKeys)));
    for (const c of result.failed) restoreColors(c);
    notifyDomainsChanged();
    fail(writeProblem(result));
  };

  /** Pick a colour for a label; also how a label is created ahead of any Element using it. */
  const setColor = (name: string, colorKey: string): Promise<void> => {
    const changes = writable.map((d): ColorChange => {
      const before = currentColors(d.id);
      return { domainId: d.id, before, after: { ...before, [name]: colorKey }, touchedKeys: [name] };
    });
    for (const c of changes) {
      putColors(c.domainId, c.after);
      setLabelColorLocal(c.domainId, name, colorKey);
    }
    setError(null);
    return enqueue(() => saveColors(changes));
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
   * actually failed revert. The colour writes are skipped whenever any Element
   * write failed — with some Elements still carrying the old name, `from`'s
   * colour is still in use and dropping it would leave those un-renamed rows
   * colourless.
   */
  const rewrite = (rows: readonly LabelUsageRow[], writes: readonly LabelWrite[], changes: readonly ColorChange[]): Promise<void> => {
    const labelsBefore = new Map(rows.map((r) => [r.id, r.labels]));
    putRows(writes);
    for (const c of changes) putColors(c.domainId, c.after);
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
          for (const c of changes) restoreColors(c);
          fail(translate('Changed {done} of {total} Elements. The rest were left as they were: {error}', {
            done: writes.length - failedIndices.length, total: writes.length, error: settingsErrorMessage(firstError),
          }));
          return;
        }
        await saveColors(changes);
      } finally {
        setBusy(false);
      }
    });
  };

  /** The Elements a rewrite reaches: those in a Domain the viewer may change. */
  const reachableRows = () => uniqueRows(writable.map((d) => usage.get(d.id) ?? []));

  const rename = (from: string, to: string): Promise<void> => {
    if (!loaded || busy || from === to || writable.length === 0) return Promise.resolve();
    const rows = reachableRows();
    const color = mergeLabelColors(domains.map((d) => currentColors(d.id)))[from];
    const changes = writable.map((d): ColorChange => {
      const before = currentColors(d.id);
      return { domainId: d.id, before, after: renameLabelColorTo(before, from, to, color), touchedKeys: renameTouchedColorKeys(before, from, to) };
    });
    return rewrite(rows, planLabelRename(rows, from, to), changes);
  };

  const remove = (name: string): Promise<void> => {
    if (!loaded || busy || writable.length === 0) return Promise.resolve();
    const rows = reachableRows();
    const changes = writable.map((d): ColorChange => {
      const before = currentColors(d.id);
      return { domainId: d.id, before, after: removeLabelColor(before, name), touchedKeys: [name] };
    });
    return rewrite(rows, planLabelRemove(rows, name), changes);
  };

  return {
    entries, loaded, reach, loadError, error, busy, setColor, rename, remove,
    loading: domainsLoading,
    empty: domains.length === 0,
  };
}
