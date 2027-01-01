import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// P-36 (ELE_ATHP-066): the continuous drive engine — a state-driven
// dispatch loop, separate from the time-driven heartbeat. While the
// ledger holds unfinished work, the engine mechanically picks the next
// item and starts it; it does not depend on a model's motivation or on
// turn boundaries. It stops only when the ledger is exhausted
// (recorded as state='exhausted', and it revives when work appears) or
// when a person stops it (state='stopped', with the reason recorded).
// There is no silent-stop state.
//
// Slice 1 picks two classes, in order:
//   (a) paused runs of any origin with a recorded error — the
//       DEF-P1-011 class, whose writes landed but whose report died —
//       resumed up to DRIVE_ATTEMPT_CAP times, then capped visibly.
//   (b) handoff successors (task_handoffs.to_element_id, P-35) sitting
//       in todo / in_progress with no open run and no live lease — an
//       execute run is started for the Element.
// The stale-running revive and the automation-origin resume already
// live in the tick itself; this section is the ledger-state half.

export const DRIVE_ATTEMPT_CAP = 3;
export const DRIVE_CAP_GRACE_MS = 10 * 60_000;
import { OPEN_RUN_STATUSES } from "./runStatus.ts";
import { isExternallyDelegatedRunner } from "./runnerTools.ts";

export interface PausedRunRow {
  id: string;
  element_id: string | null;
  activity_space_id: string;
  triggered_by: string | null;
  drive_attempts: number;
  last_drive_at: string | null;
}

export interface SuccessorRow {
  elementId: string;
  activity_space_id: string;
  status: string;
  claim_expires_at: string | null;
  driveRuns: number;
}

export type DriveCandidate =
  | { kind: "resume_run"; run: PausedRunRow }
  | { kind: "start_element"; successor: SuccessorRow }
  | { kind: "cap_run"; run: PausedRunRow }
  | { kind: "cap_element"; successor: SuccessorRow };

/**
 * Pure. Order the drive's work for one Space: capped items first (so a
 * stuck item is visibly closed out instead of silently retried),
 * then paused-run resumes, then successor starts. At most one start
 * per Space per tick is the caller's bound, not the picker's.
 */
export function pickDriveCandidates(
  pausedRuns: PausedRunRow[],
  successors: SuccessorRow[],
  now: Date,
): DriveCandidate[] {
  const out: DriveCandidate[] = [];
  for (const run of pausedRuns) {
    if (run.drive_attempts >= DRIVE_ATTEMPT_CAP) {
      const last = run.last_drive_at ? Date.parse(run.last_drive_at) : 0;
      if (now.getTime() - last >= DRIVE_CAP_GRACE_MS) out.push({ kind: "cap_run", run });
    }
  }
  for (const s of successors) {
    if (s.driveRuns >= DRIVE_ATTEMPT_CAP) out.push({ kind: "cap_element", successor: s });
  }
  for (const run of pausedRuns) {
    if (run.drive_attempts < DRIVE_ATTEMPT_CAP) out.push({ kind: "resume_run", run });
  }
  const cappedElements = new Set(out.filter((c) => c.kind === "cap_element").map((c) => (c as { successor: SuccessorRow }).successor.elementId));
  const resumedElements = new Set(out.filter((c) => c.kind === "resume_run").map((c) => (c as { run: PausedRunRow }).run.element_id).filter(Boolean));
  for (const s of successors) {
    if (s.driveRuns >= DRIVE_ATTEMPT_CAP) continue;
    if (cappedElements.has(s.elementId) || resumedElements.has(s.elementId)) continue;
    out.push({ kind: "start_element", successor: s });
  }
  return out;
}

/** Pure. Whether the engagement's ROOT is itself a start candidate.
 *  Candidacy originally covered only handoff successors and
 *  sub-elements, so an engagement placed on a fresh Element kept it
 *  counted as pending (the engagement stayed alive) yet never started
 *  it — the work sat in todo forever (found live 2026-12-05, B3
 *  re-proof). The root starts under the same conditions as a
 *  successor: open status, no live lease, no open run, and not already
 *  listed as a successor. */
export function rootIsStartCandidate(args: {
  rootStatus: string | null | undefined;
  claimExpiresAt: string | null | undefined;
  alreadyListed: boolean;
  now: Date;
}): boolean {
  if (args.alreadyListed) return false;
  if (args.rootStatus !== "todo" && args.rootStatus !== "in_progress") return false;
  if (args.claimExpiresAt && Date.parse(args.claimExpiresAt) > args.now.getTime()) return false;
  return true;
}

export interface DriveDeps {
  sessionFor: (userId: string) => Promise<{ jwt: string }>;
  startRun: (jwt: string, runId: string, extra?: Record<string, unknown>) => Promise<void>;
  aiWorkerOf: (spaceId: string) => Promise<string | null>;
}

export interface DriveResult {
  picked: number;
  resumed: number;
  capped: number;
  exhausted: number;
  spacesScanned: number;
}

async function spaceOwner(admin: SupabaseClient, spaceId: string): Promise<string | null> {
  const { data } = await admin.from("activity_space_members")
    .select("user_id").eq("activity_space_id", spaceId).eq("role", "owner").limit(1).maybeSingle();
  return (data as { user_id?: string } | null)?.user_id ?? null;
}

async function recordState(
  admin: SupabaseClient, spaceId: string, patch: Record<string, unknown>,
): Promise<void> {
  await admin.from("drive_states")
    .upsert({ activity_space_id: spaceId, ...patch, updated_at: new Date().toISOString() }, { onConflict: "activity_space_id" });
}

/**
 * Pure. The element set an engagement covers: its root, everything the
 * handoff chain reaches from it (task_handoffs from -> to), and
 * sub-elements of anything in the set. The drive acts only inside
 * engaged sets — outside an engagement, work runs the ordinary way.
 */
export function engagementElementSet(
  rootId: string,
  handoffEdges: { from: string; to: string }[],
  parentLinks: { id: string; parent_id: string | null }[],
): Set<string> {
  const childrenOf = new Map<string, string[]>();
  for (const l of parentLinks) {
    if (!l.parent_id) continue;
    const arr = childrenOf.get(l.parent_id) ?? [];
    arr.push(l.id);
    childrenOf.set(l.parent_id, arr);
  }
  const nextOf = new Map<string, string[]>();
  for (const e of handoffEdges) {
    const arr = nextOf.get(e.from) ?? [];
    arr.push(e.to);
    nextOf.set(e.from, arr);
  }
  const set = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const nxt of [...(nextOf.get(cur) ?? []), ...(childrenOf.get(cur) ?? [])]) {
      if (!set.has(nxt)) { set.add(nxt); queue.push(nxt); }
    }
  }
  return set;
}

interface EngagementRow {
  id: string;
  activity_space_id: string;
  root_element_id: string;
  started_by?: string | null;
  created_at: string;
}

/** Pure. Picks the actor who started an engagement (D5: never elevate a member's engagement to Space owner). */
export function engagementActorOf(eng: { started_by?: string | null }, fallbackOwnerId: string | null): string | null {
  return eng.started_by ?? fallbackOwnerId;
}

/**
 * One drive pass over every ACTIVE ENGAGEMENT (bounded). The drive is
 * a mode engaged for a long task (owner correction, 2026-12-04): no
 * engagement, no drive. Starts at most one item per engagement per
 * tick. Engagement ends are recorded (ledger exhausted / root
 * terminal); caps land as a blocked Element plus a comment — a
 * visible stop, never a silent one.
 */
export async function runDriveEngine(
  admin: SupabaseClient,
  now: Date,
  deps: DriveDeps,
): Promise<DriveResult> {
  const result: DriveResult = { picked: 0, resumed: 0, capped: 0, exhausted: 0, spacesScanned: 0 };

  const { data: engData } = await admin.from("drive_engagements")
    .select("id, activity_space_id, root_element_id, started_by, created_at").eq("state", "active").limit(50);
  const engagements = (engData ?? []) as EngagementRow[];
  if (!engagements.length) return result;

  const { data: stateRows } = await admin.from("drive_states").select("activity_space_id, state, enabled");
  const states = new Map((stateRows ?? []).map((r) => [(r as { activity_space_id: string }).activity_space_id, r as { state: string; enabled: boolean }]));

  // The handoff graph, once per pass.
  const { data: edgeData } = await admin.from("task_handoffs")
    .select("from_element_id, to_element_id").eq("state", "closed").not("to_element_id", "is", null).limit(500);
  const edges = (edgeData ?? []).map((r) => ({ from: (r as { from_element_id: string }).from_element_id, to: (r as { to_element_id: string }).to_element_id }));

  const spacesWithActive = new Set<string>();

  for (const eng of engagements) {
    const spaceId = eng.activity_space_id;
    const st = states.get(spaceId);
    if (st && (st.enabled === false || st.state === "stopped")) continue;
    spacesWithActive.add(spaceId);
    result.spacesScanned += 1;

    // The engagement's element set: root + handoff chain + sub-elements.
    const { data: rootRow } = await admin.from("elements").select("status, claim_expires_at").eq("id", eng.root_element_id).maybeSingle();
    const rootStatus = (rootRow as { status?: string } | null)?.status;
    const rootClaimExpiresAt = (rootRow as { claim_expires_at?: string | null } | null)?.claim_expires_at ?? null;
    if (rootStatus === "done" || rootStatus === "cancelled" || !rootRow) {
      await admin.from("drive_engagements").update({
        state: "ended", end_reason: rootRow ? "root_terminal" : "root_missing", ended_at: now.toISOString(),
      }).eq("id", eng.id);
      result.exhausted += 1;
      continue;
    }
    // Parent links for the BFS: elements whose parent is already known
    // to be reachable are fetched round by round inside the set build.
    let frontier = [eng.root_element_id];
    const parentLinks: { id: string; parent_id: string | null }[] = [];
    for (let round = 0; round < 5 && frontier.length; round++) {
      const { data: kids } = await admin.from("elements").select("id, parent_id").in("parent_id", frontier).limit(200);
      const rows = (kids ?? []) as { id: string; parent_id: string | null }[];
      parentLinks.push(...rows);
      frontier = rows.map((r) => r.id);
    }
    const set = engagementElementSet(eng.root_element_id, edges, parentLinks);
    const setIds = [...set];

    // (a) paused runs with an error, inside the set, except heartbeat wakes.
    const { data: pausedData } = await admin.from("agent_runs")
      .select("id, element_id, activity_space_id, triggered_by, drive_attempts, last_drive_at")
      .eq("activity_space_id", spaceId).eq("status", "paused").not("error", "is", null)
      .neq("mode", "heartbeat").in("element_id", setIds)
      .order("created_at").limit(10);
    const pausedRuns = (pausedData ?? []) as PausedRunRow[];

    // (b) handoff successors AND Sub-elements of the engagement root inside the set,
    // no open run, no live lease (D5).
    const subElementIds = parentLinks.map((l) => l.id).filter((id) => id !== eng.root_element_id);
    const successorIds = [...new Set([
      ...edges.filter((e) => set.has(e.to)).map((e) => e.to),
      ...subElementIds,
    ])];
    let pendingCount = rootStatus === "todo" || rootStatus === "in_progress" ? 1 : 0;
    if (successorIds.length) {
      const { count } = await admin.from("elements")
        .select("id", { count: "exact", head: true })
        .in("id", successorIds).in("status", ["todo", "in_progress"]);
      pendingCount += count ?? 0;
    }
    const successors: SuccessorRow[] = [];
    if (successorIds.length) {
      const { data: els } = await admin.from("elements")
        .select("id, status, claim_expires_at, runner")
        .in("id", successorIds).in("status", ["todo", "in_progress"]);
      for (const el of (els ?? []) as { id: string; status: string; claim_expires_at: string | null; runner?: string | null }[]) {
        // CM-15: Elements delegated to an external runner (e.g. claude-code) are
        // owned externally — Clayware's in-app drive engine never claims or starts them.
        if (isExternallyDelegatedRunner(el.runner)) continue;
        if (el.claim_expires_at && Date.parse(el.claim_expires_at) > now.getTime()) continue;
        const { count: openCount } = await admin.from("agent_runs")
          .select("id", { count: "exact", head: true })
          .eq("element_id", el.id).in("status", OPEN_RUN_STATUSES);
        if ((openCount ?? 0) > 0) continue;
        // Attempts are counted per engagement episode: a human re-engaging
        // after a capped episode is a new judgment, so runs from earlier
        // engagements do not burn this engagement's attempts. (Found live
        // 2026-12-04: an element whose attempts were burned by an outage
        // in a previous engagement could never be driven again.)
        const { count: driveCount } = await admin.from("agent_runs")
          .select("id", { count: "exact", head: true })
          .eq("element_id", el.id).eq("triggered_from", "drive")
          .gte("created_at", eng.created_at);
        successors.push({
          elementId: el.id, activity_space_id: spaceId, status: el.status,
          claim_expires_at: el.claim_expires_at, driveRuns: driveCount ?? 0,
        });
      }
    }

    // The root itself as a start candidate (see rootIsStartCandidate):
    // an engagement engaged on a fresh Element must start it.
    if (rootIsStartCandidate({
      rootStatus,
      claimExpiresAt: rootClaimExpiresAt,
      alreadyListed: successorIds.includes(eng.root_element_id),
      now,
    })) {
      const { count: rootOpen } = await admin.from("agent_runs")
        .select("id", { count: "exact", head: true })
        .eq("element_id", eng.root_element_id).in("status", OPEN_RUN_STATUSES);
      if ((rootOpen ?? 0) === 0) {
        const { count: rootDriveCount } = await admin.from("agent_runs")
          .select("id", { count: "exact", head: true })
          .eq("element_id", eng.root_element_id).eq("triggered_from", "drive")
          .gte("created_at", eng.created_at);
        successors.push({
          elementId: eng.root_element_id, activity_space_id: spaceId, status: rootStatus as string,
          claim_expires_at: rootClaimExpiresAt, driveRuns: rootDriveCount ?? 0,
        });
      }
    }

    const candidates = pickDriveCandidates(pausedRuns, successors, now);
    let acted = false;
    for (const c of candidates) {
      if (c.kind === "cap_run" || c.kind === "cap_element") {
        const elementId = c.kind === "cap_run" ? c.run.element_id : c.successor.elementId;
        if (c.kind === "cap_run") {
          await admin.from("agent_runs").update({
            status: "failed", finished_at: now.toISOString(),
            error: "drive: 再派遣の上限に達したため終了として記録（P-36）",
          }).eq("id", c.run.id).eq("status", "paused");
        }
        if (elementId) {
          const { data: elRow } = await admin.from("elements").select("status").eq("id", elementId).maybeSingle();
          if ((elRow as { status?: string } | null)?.status !== "done") {
            await admin.from("elements").update({ status: "blocked", updated_at: now.toISOString() }).eq("id", elementId);
            await admin.from("element_comments").insert({
              element_id: elementId,
              content: "**駆動エンジン: 再派遣の上限に達しました** — 自動の再開を上限回数まで試しましたが完了しませんでした。止まった理由と経緯は run の記録にあります。人の判断で再開する場合は、この Element を todo / in_progress に戻してください（駆動が再び拾います）。",
              author_id: null, author_kind: "ai_agent", author_name: "The Agent (drive)",
            });
          }
        }
        result.capped += 1;
        acted = true;
        continue;
      }
      if (acted) continue; // one start per engagement per tick

      if (c.kind === "resume_run") {
        const run = c.run;
        const userId = run.triggered_by ?? (await spaceOwner(admin, spaceId));
        if (!userId) continue;
        await admin.from("agent_runs").update({
          drive_attempts: run.drive_attempts + 1, last_drive_at: now.toISOString(),
        }).eq("id", run.id);
        const session = await deps.sessionFor(userId);
        await deps.startRun(session.jwt, run.id, { resume: true });
        result.picked += 1; result.resumed += 1; acted = true;
        await recordState(admin, spaceId, { state: "running", last_scan_at: now.toISOString(), last_pick_element_id: run.element_id });
      } else {
        const s = c.successor;
        // D5: run as engagement.started_by (never elevate a member's engagement to Space owner).
        // If started_by left the Space, end the engagement cleanly and notify the Space owner.
        const ownerId = await spaceOwner(admin, spaceId);
        let actorId = engagementActorOf(eng, ownerId);
        if (eng.started_by) {
          const { data: mem } = await admin.from("activity_space_members")
            .select("user_id").eq("activity_space_id", spaceId).eq("user_id", eng.started_by).maybeSingle();
          if (!mem) {
            await admin.from("drive_engagements").update({
              state: "ended", end_reason: "starter_left", ended_at: now.toISOString(),
            }).eq("id", eng.id);
            if (ownerId) {
              await admin.from("notifications").insert({
                recipient_id: ownerId, actor_name: "The Agent (drive)", kind: "status_change",
                element_id: eng.root_element_id,
                title: "駆動エンジンを終了しました（開始者が Space を退出）",
                body: "開始したメンバーが Space に所属していないため、自動駆動を終了しました。",
              }).then(() => {}, () => {});
            }
            result.exhausted += 1;
            acted = true;
            break;
          }
          actorId = eng.started_by;
        }
        if (!actorId) continue;
        const workerId = await deps.aiWorkerOf(spaceId);
        const { data: runRow, error } = await admin.from("agent_runs")
          .insert({
            activity_space_id: spaceId, element_id: s.elementId, triggered_by: actorId,
            triggered_from: "drive", mode: "execute", status: "queued", worker_id: workerId,
            drive_attempts: 1, last_drive_at: now.toISOString(),
          })
          .select("id").single();
        if (error || !runRow) continue;
        const session = await deps.sessionFor(actorId);
        try {
          await deps.startRun(session.jwt, (runRow as { id: string }).id);
        } catch (e) {
          // UND-10: keep the run queued on transient dispatch failure so the
          // tick's queued pickup retries it (up to DRIVE_ATTEMPT_CAP); only
          // mark failed when this attempt already exhausted the cap.
          const errText = e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300);
          const attempts = s.driveRuns + 1;
          await admin.from("agent_runs").update(
            attempts >= DRIVE_ATTEMPT_CAP
              ? { status: "failed", error: errText, finished_at: now.toISOString(), drive_attempts: attempts, last_drive_at: now.toISOString() }
              : { error: `drive dispatch retry pending: ${errText}`.slice(0, 300), drive_attempts: attempts, last_drive_at: now.toISOString() },
          ).eq("id", (runRow as { id: string }).id).eq("status", "queued");
          continue;
        }
        result.picked += 1; acted = true;
        await recordState(admin, spaceId, { state: "running", last_scan_at: now.toISOString(), last_pick_element_id: s.elementId });
      }
    }

    if (!acted) {
      const { count: openCount } = await admin.from("agent_runs")
        .select("id", { count: "exact", head: true })
        .eq("activity_space_id", spaceId).in("element_id", setIds).in("status", OPEN_RUN_STATUSES);
      if ((openCount ?? 0) === 0 && candidates.length === 0 && pendingCount === 0) {
        await admin.from("drive_engagements").update({
          state: "ended", end_reason: "ledger_exhausted", ended_at: now.toISOString(),
        }).eq("id", eng.id);
        result.exhausted += 1;
      } else {
        await recordState(admin, spaceId, { state: "running", last_scan_at: now.toISOString() });
      }
    }
  }

  // Spaces whose engagements all ended read as exhausted.
  for (const spaceId of spacesWithActive) {
    const { count: stillActive } = await admin.from("drive_engagements")
      .select("id", { count: "exact", head: true })
      .eq("activity_space_id", spaceId).eq("state", "active");
    if ((stillActive ?? 0) === 0) {
      await recordState(admin, spaceId, { state: "exhausted", last_scan_at: now.toISOString() });
    }
  }
  return result;
}
