// Which of the automations tick's work is due this minute.
//
// pg_cron calls the tick every minute, because work a person or a run is
// waiting on — a schedule, a stopped run, a wake, an email — must start
// within one. The rest of what the tick does waits on nobody: it lapses
// what ran out days ago and derives records from finished runs. Each of
// those steps reads rows that keep until it looks, so a slot that is missed
// is made up by the next. A row that is overwritten in place does not keep:
// what reads one stays on every tick (definition tests, in the failures step). They take turns instead, each in its own minute, so an idle
// database is not asked the same questions 1,440 times a day and no minute
// carries them all.

export interface TickDuties {
  /** Lapse undecided approvals, questions and drafts, retire memory
   *  episodes, close abandoned measurements, sweep uploaded chat files. */
  expiry: boolean;
  /** Pair finished runs with their human signal (outcome records). */
  outcomes: boolean;
  /** Aggregate sealed failures into failure modes (all surfaces). */
  failures: boolean;
  /** Judge the records: calibration, constraints, autonomy. */
  judgement: boolean;
  /** Find connections whose last test has aged out. */
  retests: boolean;
  /** Delete events past a Space's retention and check the log's health. */
  retention: boolean;
}

/** How often each of the ten-minute duties comes round. */
export const SLOT_MINUTES = 10;
const RETENTION_MINUTE = 10;

export function tickDuties(now: Date): TickDuties {
  const minute = now.getUTCMinutes();
  const slot = minute % SLOT_MINUTES;
  return {
    expiry: slot === 1,
    outcomes: slot === 3,
    failures: slot === 5,
    // After outcomes: it reads the rows that step has just written.
    judgement: slot === 7,
    retests: slot === 9,
    // Once an hour, in a minute no ten-minute duty takes.
    retention: minute === RETENTION_MINUTE,
  };
}
