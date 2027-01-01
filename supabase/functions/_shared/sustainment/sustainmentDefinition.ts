// =============================================================
// A Sustainment function's definition document, contract `sustainment/v0`
// (PRODUCT.md §9.4): what the function is for, and what it keeps, in the
// resources–events–agents vocabulary of §9.3.
//
// Two layers. Each section is a list of short lines a person can read and
// edit (notes). Beside them, `types`, `norms`, `intakes` and `approvals`
// hold what the kernel reads as values: the kinds of record the function
// keeps with the company's own fields, the rules over them (an expression or
// a value, with the days it is in effect and its version), where records
// come in from (a source's columns read into a type's fields, and which of
// them tell one row from another), and who confirms a type's claims, in
// which steps, each step for the claims its condition holds for (the
// ledger lets only them confirm, and asks them in the Inbox). Amounts carry their currency and
// quantities their unit (principle 7); the names, categories, rates and
// thresholds are the company's values, never the vessel's words.
//
// `definitionErrors` is the check a definition passes before it can be
// published: names, field types, references, the expressions' syntax and
// what each intake reads.
//
// Pure: the hooks store this in `sustainment_functions.definition`, the
// page reads it back through `readDefinition`. The API and MCP entry
// (supabase/functions/_shared/sustainment/sustainmentTools.ts) checks the same shape
// through supabase/functions/_shared/sustainment/sustainmentDefinition.ts, which is
// this file byte for byte (a test keeps them equal): change this one and
// copy it over. It imports nothing, so the copy runs on Deno as it is.
// =============================================================

export const DEFINITION_CONTRACT = 'sustainment/v0' as const;

/** The sections, in the order the page shows them. */
export const DEFINITION_SECTIONS = ['things', 'commitments', 'facts', 'matches', 'norms', 'time', 'intake', 'approvals'] as const;
export type DefinitionSection = typeof DEFINITION_SECTIONS[number];

/** Each section's name and the question it answers, in English; the page
 *  translates them. */
export const SECTION_META: Record<DefinitionSection, { label: string; hint: string }> = {
  things: { label: 'Things', hint: 'Parties, resources, places and documents it keeps track of' },
  commitments: { label: 'Commitments', hint: 'What is expected to happen: orders, contracts, budgets' },
  facts: { label: 'Facts', hint: 'What actually happened, with the day it happened' },
  matches: { label: 'Matches', hint: 'Which facts fulfil which commitments' },
  norms: { label: 'Rules', hint: 'Calculations, checks and conditions to keep' },
  time: { label: 'Dates', hint: 'Deadlines, closing days and cycles' },
  intake: { label: 'Intake', hint: 'Where records come in from: email, PDF, statements' },
  approvals: { label: 'Approvals', hint: 'Who confirms what, and in which order' },
};

/** What a type is in §9.3: one of the things, a commitment, or a fact. */
const REA_KINDS = ['party', 'resource', 'place', 'document', 'commitment', 'fact'] as const;

/** The kinds of value a company's field can hold. `money` is an amount
 *  with its currency, `quantity` an amount with its unit, `choice` one of
 *  the company's own options, `ref` a record of another type. */
const FIELD_TYPES = ['text', 'number', 'money', 'quantity', 'date', 'datetime', 'boolean', 'choice', 'ref'] as const;

/** How a text field is shown and taken on the screens. */
export const FIELD_FORMATS = ['multiline', 'email', 'phone', 'url'] as const;

/** The cycles a rule's value can repeat over (a budget per month). */
const NORM_PERIODS = ['day', 'week', 'month', 'quarter', 'year'] as const;

export interface FieldDef {
  /** The name expressions use: letters, digits and `_`. */
  key: string;
  /** The name people read, in the company's language. */
  label?: string;
  /** One of FIELD_TYPES; anything else is reported by the check. */
  type: string;
  /** A money field held in one currency only (ISO 4217, e.g. `EUR`). */
  currency?: string;
  /** A quantity field held in one unit only. */
  unit?: string;
  /** A quantity field without one unit: the units its values may be in,
   *  each value carrying its own (a line in kg, the next in pieces). */
  units?: string[];
  /** A choice field's options. */
  options?: string[];
  /** A ref field's type key. */
  ref?: string;
  /** How the screens show and take a text field (FIELD_FORMATS): several
   *  lines, a mail address, a phone number, a web address. Nothing else
   *  reads it. */
  format?: string;
  /** What to write, shown under the field's name where it is written: its
   *  form, an example, where to find it. */
  help?: string;
}

export interface TypeDef {
  key: string;
  label?: string;
  /** One of REA_KINDS; anything else is reported by the check. */
  kind: string;
  /** The field the screens call a record by: its first text field when not
   *  given (typeTitle in screens.ts). */
  title?: string;
  fields: FieldDef[];
}

/** Amounts are decimal strings, so no amount is rounded on its way in. */
export interface Money { amount: string; currency: string }
export interface Quantity { amount: string; unit: string }
export interface Decimal { amount: string }
export type NormValue = Money | Quantity | Decimal | string | boolean;

export interface NormDef {
  key: string;
  label?: string;
  /** The type it is checked on; its fields are then names in `expr`. */
  on?: string;
  /** A CEL expression (§9.4). On a type, without `derive`, it is a check:
   *  true when a record keeps the rule. */
  expr?: string;
  /** A field of the `on` type the expression's value goes into: the ledger
   *  fills it on a claim that leaves it out, and reports a claim that gives
   *  another value as not keeping the rule. */
  derive?: string;
  /** A claim that does not keep the rule is refused, not taken in and
   *  reported. */
  refuse?: boolean;
  /** A value the rule holds: a budget, a rate, a threshold. */
  value?: NormValue;
  /** The value holds per this period. */
  per?: string;
  /** First and last day in effect (`yyyy-MM-dd`, both included). Open
   *  when missing. */
  valid_from?: string;
  valid_to?: string;
  /** Versions of one rule share its key and do not overlap in time. */
  version: number;
  /** The proposal this version came in by, through the rule's approval
   *  (NormApprovalDef): who proposed it and who approved it, step by step,
   *  are kept with the proposal, not here. Only the ledger writes it. */
  proposal?: string;
}

/** What an intake reads: rows with named columns (a CSV, an export), or
 *  one file that arrived (a PDF, a picture, a mail's text), which the
 *  Sustainment's own AI reads into one claim. */
const INTAKE_READS = ['rows', 'file'] as const;
/** What an intake does with a row it already took in, sent again with other values. */
export const INTAKE_ON_CHANGE = ['skip', 'restate'] as const;

/** Where records come in from (a statement, an export, a document that
 *  arrived), read as values: each row of the source, or each file, becomes
 *  a claim of one type. What the columns or the document's items are
 *  called, how amounts and days are written, and the currency are the
 *  company's; the kernel only reads them. */
export interface IntakeDef {
  key: string;
  label?: string;
  /** One of INTAKE_READS; `rows` when missing. Anything else is reported
   *  by the check. */
  reads?: string;
  /** The type each row or file becomes. */
  type: string;
  /** Field key → the source's column that holds it; for a file, what the
   *  document calls the item (the words printed beside it). */
  columns: Record<string, string>;
  /** The fields that tell one row of the source from another, so the same
   *  row coming in twice is kept once. Every field it reads when missing.
   *  A file is told apart by its own content, so a file intake has none. */
  row_key?: string[];
  /** One of INTAKE_ON_CHANGE: what a row does whose key the ledger already
   *  has but whose values differ — the source sent the row again, corrected.
   *  `skip` (the default) leaves the ledger as it is and names the row in
   *  the answer; `restate` corrects the record standing for that row (its
   *  reversal and the row's values as a new claim restating it). A file
   *  intake has none: a changed file is another file. */
  on_change?: string;
  /** The field holding the day it happened (a date or datetime field). */
  occurred?: string;
  /** The currency of money fields that do not fix one (ISO 4217). */
  currency?: string;
  /** The decimal mark amounts are written with: `.` (the default) or `,`. */
  decimal?: string;
  /** How days are written, from yyyy, MM / M, dd / d and separators, e.g.
   *  `dd.MM.yyyy`. Year, month, day in that order when missing. */
  date_format?: string;
  /** What starts the intake without anyone sending it in. Absent: records
   *  come in only when someone (a person, the Agent) hands them over. */
  trigger?: IntakeTrigger;
}

/** The kinds of trigger: a mail that arrives in the Space's connected
 *  mailbox, a call to the intake's own webhook, or a time to fetch a file
 *  from an address. Which mailbox, sender, subject or address is the
 *  company's; the kernel only knows the kinds. */
const TRIGGER_KINDS = ['mail', 'webhook', 'schedule'] as const;
/** What a mail trigger reads from a mail: one kind of attachment, any
 *  attachment it can read, or the mail's own text. Absent: its
 *  attachments, or its text when it has none. */
const MAIL_PARTS = ['pdf', 'image', 'text', 'any', 'body'] as const;
/** How often a mail trigger looks, in minutes; the scheduler
 *  (supabase/functions/_shared/sustainment/sustainmentTriggers.ts) looks every 15 when
 *  the definition does not say. */
const MAIL_EVERY = { min: 5, max: 1440 } as const;

export interface IntakeTrigger {
  /** One of TRIGGER_KINDS; anything else is reported by the check. */
  on: string;
  /** mail: the sender's address, or the part after `@`. */
  from?: string;
  /** mail: words the subject contains. */
  subject?: string;
  /** mail: one of MAIL_PARTS. */
  attachment?: string;
  /** mail: minutes between looks (MAIL_EVERY). */
  every?: number;
  /** schedule: when to fetch, as five cron fields (minute hour day month weekday). */
  cron?: string;
  /** schedule: the IANA time zone the cron is read in; UTC when missing. */
  timezone?: string;
  /** schedule: the https address the file is fetched from. */
  url?: string;
}

/** Who may confirm a step, besides named Workers: the Space's owners, or
 *  any member of it. */
const APPROVAL_ROLES = ['owner', 'member'] as const;
/** Who may not confirm a step even when the step names them: the person
 *  who stated the claim being confirmed (`claimant`: whoever recorded it,
 *  or the person the Agent or an intake recorded it for; a proposed correction's
 *  claimant is whoever proposed it). Separating who states from who
 *  approves is the company's choice; the kernel keeps only the shape. */
export const STEP_NOT_BY = ['claimant'] as const;
/** A claim goes through at most this many steps. */
const MAX_APPROVAL_STEPS = 8;
const WORKER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One step of an approval: who may confirm the claim at this point. */
export interface ApprovalStep {
  /** What the step is called (the team's word for it). */
  label?: string;
  /** One of APPROVAL_ROLES: the Space's members with that role. */
  role?: string;
  /** Workers (people with an account) who may confirm it, by id. */
  workers?: string[];
  /** The Agent, working for someone the step names, may confirm it, when the
   *  claim keeps the rules and it is sure; what it does not confirm waits
   *  on the people above. */
  ai?: boolean;
  /** A CEL expression over the type's fields, the rules and the types
   *  (as a rule on the type reads them): the step is gone through only by
   *  a claim it is true of. A step without one is gone through by every
   *  claim. The thresholds and who decides are the company's values; the
   *  vessel keeps only the shape (approvalRoute). Besides those names it
   *  reads STEP_NAMES. */
  when?: string;
  /** Who of STEP_NOT_BY may not confirm the step, though it names them:
   *  the ledger refuses their confirmation and does not ask them. */
  not_by?: string[];
}

/** The names a step's condition (`when`) has besides the type's fields, the
 *  rules and the types, and nothing else has: whether the claim is a
 *  proposed correction of a confirmed record (`corrects`, true or false),
 *  and that confirmed record (`was`, its fields read as `was.<field>`). A
 *  claim that corrects nothing has a `was` with no fields, so a condition
 *  reading one is not worked out (the step is gone through) unless
 *  `corrects && …` settles it first. */
export const STEP_NAMES = ['corrects', 'was'] as const;

/** Who confirms the claims of one type, in which order (PRODUCT.md §9.2,
 *  §9.4 approvals). A claim of the type is confirmed once the last step it
 *  goes through is; steps with a condition (`when`) are gone through only
 *  by the claims it holds for. The ledger refuses a confirmation from
 *  anyone the step does not name, and each step's people see the claim
 *  waiting in their Inbox. A type with no approval is confirmed once, by
 *  any member. */
export interface ApprovalDef {
  key: string;
  label?: string;
  /** The type whose claims it confirms. */
  type: string;
  steps: ApprovalStep[];
  /** Who may cancel a claim of the type once it is confirmed. Without it,
   *  anyone who may write to the ledger can. */
  reversal?: ReversalDef;
}

/** Who may cancel (reverse) a confirmed claim, named as a step names who
 *  confirms one (PRODUCT.md §9.4 permissions, history). The ledger refuses
 *  a plain reversal of a confirmed claim from anyone it does not name, an
 *  AI's unless `ai`, and one without a reason (note) when `reason`; it
 *  keeps who the cancellation was made as on the record. A correction of
 *  a confirmed claim is a proposal through the approval's steps instead. */
export interface ReversalDef {
  label?: string;
  /** One of APPROVAL_ROLES: the Space's members with that role. */
  role?: string;
  /** Workers (people with an account) who may cancel it, by id. */
  workers?: string[];
  /** The Agent, working for someone named here, may cancel it. */
  ai?: boolean;
  /** A cancellation carries a reason (note). */
  reason?: boolean;
}

/** Who approves a new version of a rule, in which order (PRODUCT.md §9.4
 *  norms, permissions, history). A version proposed for the rule waits
 *  outside the definition, which keeps the versions before it in effect,
 *  until its last step is approved; the ledger then puts it among the
 *  rule's versions (withNormVersion) and keeps who proposed and who
 *  approved it. The steps have an approval's shape without a condition:
 *  every version goes through every step, and `not_by: ["claimant"]`
 *  keeps whoever proposed the version out. A rule with no approval of its
 *  own changes only with the definition. */
export interface NormApprovalDef {
  key: string;
  label?: string;
  /** The rule (a norm's key) whose new versions it approves. */
  norm: string;
  steps: ApprovalStep[];
}

/** One side of a match: the match type's reference to a record of the side,
 *  and the field of that record holding its whole amount. */
export interface MatchSide {
  /** A ref field of the match type. */
  field: string;
  /** A money or quantity field of the type that field refers to. */
  amount: string;
}

/** How records of one type tie what was expected (an invoice, an order, a
 *  schedule's instalment) to what happened (a payment, a delivery, a
 *  timesheet), each for part of an amount, many to many (PRODUCT.md §9.4
 *  matches). The matches are claims of `type` like any other, so they are
 *  confirmed, reversed and corrected as any claim is; the ledger refuses
 *  one that would settle more than a side's amount (matchProblems) and
 *  reads what is left of each side from them (projectMatches). */
export interface MatchDef {
  key: string;
  label?: string;
  /** The type whose records are the matches. One match per type. */
  type: string;
  /** The match type's money or quantity field: how much a match settles. */
  amount: string;
  /** The expected side. */
  commitment: MatchSide;
  /** The side that happened. A match may leave one side out (a shortfall
   *  written off against the expected side alone), never both. */
  fact: MatchSide;
}

/** How one record of `from` is split into lines of `to` (PRODUCT.md §9.4):
 *  a payroll row into the funds and budget lines it is charged to, an hour
 *  worked into what the client is billed and what the worker is paid, a
 *  progress claim into what is paid now and what is retained. The ledger
 *  works the lines out when the record is claimed, from `lines` over the
 *  record (as a rule on `from` reads it), and keeps them as part of the
 *  record: they go through its approval, are confirmed and reversed with
 *  it, and a correction of the record says them again (worked out afresh,
 *  or as the correction gives them). Read back, each line is a record of
 *  `to`, so rules, views and totals over `to` count it. The lines always
 *  add up to the record's amount: the kernel refuses a split that does not.
 *  Who is split how, and in what parts, is the company's. */
export interface AllocationDef {
  key: string;
  label?: string;
  /** The type whose records are split. */
  from: string;
  /** The money or quantity field of `from` holding the whole to split. */
  amount: string;
  /** The type each line is a record of. */
  to: string;
  /** The money or quantity field of `to` holding each line's part. */
  into: string;
  /** A number field of `to` holding each line's part of the whole (0.6):
   *  a line that leaves `into` out gets the whole times it, rounded to
   *  `places`, the last such line taking what is left. */
  share?: string;
  /** The decimal places a part worked out from a share is rounded to (2 for
   *  pence): the company's, as the currency's smallest unit is. The places
   *  the whole is written with when missing. */
  places?: number;
  /** A reference field of `to` to `from`: the ledger points each line at
   *  the record it splits. */
  ref?: string;
  /** A CEL expression over the record of `from`: a list of maps, one per
   *  line, from field keys of `to` to their values (`[{"fund": "FC",
   *  "share": share_fc}, {"fund": "AL", "share": share_al}]`). */
  lines: string;
}

/** The names a view's expressions have besides the type's fields, the
 *  rules and the types: the day the view is read for (`yyyy-MM-dd`), the
 *  record's stage (`claim` or `confirmed`), and, for a view a closing
 *  keeps, the record's row as the last closed period before that day kept
 *  it (`closed`, column → value) and the same period counted again from the
 *  ledger as it stands (`closed_now`). Both are empty maps when no closed
 *  period kept the record, so `has(closed.x)` tells. */
export const VIEW_NAMES = ['as_of', 'stage', 'closed', 'closed_now'] as const;

/** What the ledger works out of a type's current records for a day
 *  (PRODUCT.md §9.3, §9.4 projections): worked out again each time it is
 *  read, from the ledger as it stands, never stored (viewRows). What is
 *  left of an order, when a discount ends, what to pay: the expressions and
 *  their names are the company's; the kernel only evaluates them. */
export interface ViewDef {
  key: string;
  label?: string;
  /** The type whose current records it reads. */
  type: string;
  /** Column name → a CEL expression over the record, read as a rule on the
   *  type reads it, with VIEW_NAMES besides. */
  columns: Record<string, string>;
  /** A CEL expression: only the records it is true of are listed. */
  where?: string;
  /** The order its rows are listed, read and kept in (viewRows), first key
   *  first: a column of the view, highest first with `desc`. Rows equal on
   *  every key stay in the ledger's order; without it, the ledger's order. */
  order?: ViewOrder[];
  /** What the person reading it names each time (a project, a client, a
   *  site, a month): each a name its expressions read as they read `as_of`,
   *  so one view gives the report of whichever one is named. */
  params?: ViewParam[];
  /** How it goes out to someone outside the company (viewCsv). */
  export?: ViewExport;
}

/** What a view's parameter holds: text as given, a day (yyyy-MM-dd), or a
 *  number. */
export const VIEW_PARAM_TYPES = ['text', 'day', 'number'] as const;

/** One value a view is read with (ViewDef.params); `text` when no type is given. */
export interface ViewParam { key: string; label?: string; type?: string }

/** One key of a view's order. Days, numbers, amounts and text each order as
 *  themselves (amounts of one currency or unit by size, then by currency or
 *  unit); a row with no value comes last either way. */
export interface ViewOrder { column: string; desc?: boolean }

/** A view as someone outside the company reads it (a funder, an accounting
 *  tool, a payroll bureau): its columns under the names their format uses,
 *  in their order. The names and the format are the company's. */
export interface ViewExport {
  /** The columns that go out, in order (a list, since a stored object
   *  keeps no order): the view's column and the name it goes out under
   *  (any text; the column's own name when not given). */
  columns: { column: string; name?: string }[];
  /** The decimal places numbers and amounts are written with (2 for
   *  pence), rounded half away from zero; as worked out when not given. */
  places?: number;
  /** A last row: `label` in `column`, and in each other column the sum of
   *  its amounts over the rows, as written (to `places`). */
  total?: { label: string; column: string };
  /** Rows written last, after the total, in order: `label` in `column`, and
   *  in each column `values` names a CEL expression worked out over the
   *  view's rows (`rows`, each a map of the view's columns as worked out),
   *  `as_of` and the rules on the day; the other columns are left empty.
   *  It does not read the records of a type, so a closed period's export,
   *  written from the rows its closing kept, stays as it went out. */
  after?: ExportRow[];
  /** Rows written first, above the header, in order, as the last rows are
   *  (`label` in `column`, each column of `values` a CEL expression): what
   *  the report is about (a project, its holder, the holder's class). They
   *  read the view's parameters, `as_of`, the rules and the records of the
   *  types, not its rows. */
  before?: ExportRow[];
}

/** One last row of an export (ViewExport.after): a compensation, what is
 *  left after a set-off, a ratio, the name of the period. */
export interface ExportRow { label: string; column: string; values: Record<string, string> }

/** The names the expressions of an export's last rows read besides the rules. */
export const EXPORT_ROW_NAMES = ['rows', 'as_of'] as const;

/** What a closing asks of a period before it is closed. */
export const CLOSING_REQUIRES = ['confirmed', 'no_exceptions'] as const;

/** Closing a period (PRODUCT.md §9.4 closings): a record that the days
 *  from–to of a function are done. Once closed, the ledger refuses every
 *  claim, confirmation, reversal and restatement of the closing's types
 *  whose day (the record's occurred day, else the day it was recorded)
 *  falls in it, and the views it keeps stay as they were when it closed. A
 *  fact learned later goes in as a record of an open period, and a view
 *  reads the difference through `closed` and `closed_now`. The periods and
 *  who closes are the company's; the vessel keeps the shape. */
export interface ClosingDef {
  key: string;
  label?: string;
  /** The types whose records a closed period freezes. */
  types: string[];
  /** Who closes, as a step of an approval names them. */
  role?: string;
  workers?: string[];
  /** The Agent, working for someone named above, may close it. Without it an
   *  AI is refused. */
  ai?: boolean;
  /** CLOSING_REQUIRES: every current record of the types in the period
   *  confirmed, and none breaking a rule as the ledger now stands. */
  requires?: string[];
  /** The views whose rows the closing keeps, read for the period's last day. */
  views?: string[];
}

/** What a subject's link compares a field with on the record it hangs off:
 *  that record's id, for a reference to it. */
export const SUBJECT_ID = '$id' as const;

/** A thing the company asks the history of (PRODUCT.md §9.4 history): a
 *  claim, a supplier's invoice, an employee's day. It is one record of
 *  `type` and the records of other types tied to it by the company's keys
 *  (a claim number, an order number, an employee and a day) or by a
 *  reference, so its history is every one of those records' histories in
 *  the order recorded (subjectHistory). Which types and which keys tie them
 *  are the company's; the vessel keeps the shape. */
export interface SubjectDef {
  key: string;
  label?: string;
  /** The type of the record the subject is. */
  type: string;
  /** Fields of `type` that name a subject (a claim number), so it can be
   *  asked for by their values as well as by its record's id. */
  by?: string[];
  /** The records tied to it, in the order they are worked out. */
  related: SubjectLink[];
}

/** Records of `type` tied to the subject: those whose fields equal, on
 *  every entry of `on`, the field of a record of `of` it names (SUBJECT_ID:
 *  that record's id, for a reference). `of` is the subject's type, or the
 *  type of a link before this one, so a receipt applied to a claim through
 *  an application is reached through the application. */
export interface SubjectLink {
  type: string;
  of?: string;
  /** This type's field → the field of `of` (or SUBJECT_ID) it equals. */
  on: Record<string, string>;
}

/** How a screen lays its records out: a table, columns of cards by one
 *  field, or a month. */
export const SCREEN_LAYOUTS = ['table', 'board', 'calendar'] as const;

/** A condition a screen or a figure lists records by: the field holds one
 *  of the values (a choice, true/false, text as stored). */
export interface ScreenFilter { field: string; is: string[] }

/** A figure over a screen's records: how many, or the sum of a field. */
export interface ScreenMetric {
  key: string;
  label?: string;
  /** A money, quantity or number field; the records are counted without it. */
  sum?: string;
  filter?: ScreenFilter[];
}

/** One screen of the function as people use it (PRODUCT.md §9.8): the
 *  records of a type, or a view's rows, laid out by the vessel's parts.
 *  The definition says what to show; the parts are the vessel's, the same
 *  for every company. A type or view no screen names is still opened, on a
 *  screen made from its definition (screens.ts screensOf). */
export interface ScreenDef {
  key: string;
  label?: string;
  /** An icon as items have them (`lucide:receipt`). */
  icon?: string;
  /** Exactly one of `type` (its records) and `view` (its rows). */
  type?: string;
  view?: string;
  /** One of SCREEN_LAYOUTS; a table when not given. */
  layout?: string;
  /** The type's fields, or the view's columns, shown, in order. */
  columns?: string[];
  /** A board's columns: a choice, reference or true/false field. */
  group?: string;
  /** A calendar's day: a date field. */
  date?: string;
  order?: ViewOrder[];
  filter?: ScreenFilter[];
  metrics?: ScreenMetric[];
  /** The columns added up at a table's foot. When not given, a type's are
   *  worked out (screens.ts defaultTotals) and a view has none: the sum of
   *  a price or a rate means nothing, and only the company knows which. */
  totals?: string[];
  /** A view's column → the name people read. */
  labels?: Record<string, string>;
}

export interface FunctionDefinition {
  contract: typeof DEFINITION_CONTRACT;
  /** Who uses it and why. */
  intent: string;
  sections: Record<DefinitionSection, string[]>;
  types: TypeDef[];
  norms: NormDef[];
  intakes: IntakeDef[];
  approvals: ApprovalDef[];
  norm_approvals: NormApprovalDef[];
  matches: MatchDef[];
  allocations: AllocationDef[];
  views: ViewDef[];
  closings: ClosingDef[];
  subjects: SubjectDef[];
  screens: ScreenDef[];
}

export type FunctionStatus = 'draft' | 'published';

/** Something that keeps a definition from being published, as an English
 *  message with `{placeholders}` the page translates and fills. */
export interface DefinitionGap { message: string; values?: Record<string, string | number> }

export function emptySections(): Record<DefinitionSection, string[]> {
  return Object.fromEntries(DEFINITION_SECTIONS.map((s) => [s, []])) as unknown as Record<DefinitionSection, string[]>;
}

export function emptyDefinition(intent = ''): FunctionDefinition {
  return { contract: DEFINITION_CONTRACT, intent, sections: emptySections(), types: [], norms: [], intakes: [], approvals: [], norm_approvals: [], matches: [], allocations: [], views: [], closings: [], subjects: [], screens: [] };
}

const lines = (value: unknown): string[] => (Array.isArray(value)
  ? value.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean)
  : []);

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

const text = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
};

/** Rows of objects with a key; anything else is dropped. */
function keyed<T>(value: unknown, read: (row: Record<string, unknown>, key: string) => T): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const raw of value) {
    const row = record(raw);
    const key = row ? text(row.key) : undefined;
    if (row && key) out.push(read(row, key));
  }
  return out;
}

const optional = <T extends object>(obj: T): T =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;

function readField(row: Record<string, unknown>, key: string): FieldDef {
  return optional({
    key, label: text(row.label), type: text(row.type) ?? '',
    currency: text(row.currency), unit: text(row.unit), ref: text(row.ref),
    options: Array.isArray(row.options) ? lines(row.options) : undefined,
    units: Array.isArray(row.units) ? lines(row.units) : undefined,
    format: text(row.format), help: text(row.help),
  });
}

/**
 * The unit a quantity of field `f` is in: the field's own when it fixes
 * one (`unit`); otherwise the unit the value gives, when it is one of the
 * field's `units`. null when the value gives another unit, or none where
 * the field fixes none. `given` is what the value or the source says, if
 * anything.
 */
export function quantityUnit(f: FieldDef, given: unknown): string | null {
  const unit = typeof given === 'string' ? given.trim() : '';
  if (f.unit) return unit === '' || unit === f.unit ? f.unit : null;
  return unit !== '' && (f.units ?? []).includes(unit) ? unit : null;
}

/** An intake's column key `qty.unit` names the column holding the unit of
 *  field `qty`; this is `qty` for such a key, null for a field's own. */
export function unitColumnOf(key: string): string | null {
  return key.endsWith('.unit') && key.length > 5 ? key.slice(0, -5) : null;
}

/** The unit a stored value of quantity field `f` holds, or null. */
const storedUnit = (f: FieldDef, raw: unknown): string | null =>
  quantityUnit(f, raw && typeof raw === 'object' ? (raw as Record<string, unknown>).unit : undefined);

function readType(row: Record<string, unknown>, key: string): TypeDef {
  return optional({ key, label: text(row.label), kind: text(row.kind) ?? '', title: text(row.title), fields: keyed(row.fields, readField) });
}

/** A number written as a number is kept only while it is exact: past
 *  2^53 it may already have been rounded on its way in, so it reads as no
 *  number and the check asks for it as text. */
const exact = (n: number): string => (Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? String(n) : '');

function readValue(raw: unknown): NormValue | undefined {
  if (typeof raw === 'string' || typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return { amount: exact(raw) };
  const obj = record(raw);
  if (!obj) return undefined;
  const amount = typeof obj.amount === 'number' ? exact(obj.amount)
    : typeof obj.amount === 'string' ? obj.amount.trim() : undefined;
  if (amount === undefined) return undefined;
  // A currency or unit that is not text is kept as an empty one, so the
  // check reports it instead of the amount quietly losing it.
  if (obj.currency !== undefined) return { amount, currency: typeof obj.currency === 'string' ? obj.currency.trim() : '' };
  if (obj.unit !== undefined) return { amount, unit: typeof obj.unit === 'string' ? obj.unit.trim() : '' };
  return { amount };
}

function readNorm(row: Record<string, unknown>, key: string): NormDef {
  return optional({
    key, label: text(row.label), on: text(row.on), expr: text(row.expr), derive: text(row.derive),
    // Only a plain true refuses; anything else takes the claim in and reports it.
    refuse: row.refuse === true ? true : undefined,
    value: readValue(row.value), per: text(row.per), valid_from: text(row.valid_from), valid_to: text(row.valid_to),
    // A version that is not a number reads as 0, which the check reports.
    version: row.version === undefined ? 1 : typeof row.version === 'number' ? row.version : 0,
    proposal: typeof row.proposal === 'string' && WORKER_ID.test(row.proposal.trim()) ? row.proposal.trim().toLowerCase() : undefined,
  });
}

function readIntake(row: Record<string, unknown>, key: string): IntakeDef {
  const columns: Record<string, string> = {};
  // A column that is not text is kept as an empty one, so the check
  // reports it instead of the field quietly losing its column.
  for (const [field, column] of Object.entries(record(row.columns) ?? {})) {
    if (field.trim()) columns[field.trim()] = typeof column === 'string' ? column.trim() : '';
  }
  return optional({
    key, label: text(row.label), reads: text(row.reads), type: text(row.type) ?? '', columns,
    row_key: Array.isArray(row.row_key) ? lines(row.row_key) : undefined,
    on_change: text(row.on_change),
    occurred: text(row.occurred), currency: text(row.currency), decimal: text(row.decimal), date_format: text(row.date_format),
    trigger: readTrigger(row.trigger),
  });
}

function readTrigger(raw: unknown): IntakeTrigger | undefined {
  const row = record(raw);
  if (!row) return undefined;
  return optional({
    // A trigger with no kind is kept as an empty one, so the check reports it.
    on: text(row.on) ?? '',
    from: text(row.from), subject: text(row.subject), attachment: text(row.attachment),
    // Minutes that are not a number read as 0, which the check reports.
    every: row.every === undefined ? undefined : typeof row.every === 'number' ? row.every : 0,
    cron: text(row.cron), timezone: text(row.timezone), url: text(row.url),
  });
}

function readApproval(row: Record<string, unknown>, key: string): ApprovalDef {
  return optional({
    key, label: text(row.label), type: text(row.type) ?? '', steps: readSteps(row.steps),
    reversal: row.reversal === undefined ? undefined : readReversal(row.reversal),
  });
}

function readReversal(raw: unknown): ReversalDef {
  // Not an object reads as an empty one, which names nobody: the check
  // reports it instead of the limit quietly going away.
  const row = record(raw) ?? {};
  return optional({
    label: text(row.label), role: text(row.role),
    workers: Array.isArray(row.workers) ? lines(row.workers).map((w) => w.toLowerCase()) : undefined,
    // Only a plain true, as the ledger reads them.
    ai: row.ai === true ? true : undefined,
    reason: row.reason === true ? true : undefined,
  });
}

function readNormApproval(row: Record<string, unknown>, key: string): NormApprovalDef {
  return optional({ key, label: text(row.label), norm: text(row.norm) ?? '', steps: readSteps(row.steps) });
}

function readSteps(raw: unknown): ApprovalStep[] {
  const steps: ApprovalStep[] = [];
  // A step that is not an object is kept as an empty one, so the check
  // reports it instead of the approval quietly losing a step.
  for (const one of Array.isArray(raw) ? raw : []) {
    const step = record(one) ?? {};
    steps.push(optional({
      label: text(step.label), role: text(step.role),
      // Ids in lower case, as the database writes a uuid as text.
      workers: Array.isArray(step.workers) ? lines(step.workers).map((w) => w.toLowerCase()) : undefined,
      // Only a plain true lets the Agent confirm; anything else leaves it to people.
      ai: step.ai === true ? true : undefined,
      when: text(step.when),
      // As written, since the ledger matches the words exactly: anything but
      // a list of words reads as entries the check reports, instead of the
      // step quietly letting the claimant confirm.
      not_by: step.not_by === undefined ? undefined
        : Array.isArray(step.not_by) ? step.not_by.map((v) => (typeof v === 'string' ? v : JSON.stringify(v)))
        : [JSON.stringify(step.not_by)],
    }));
  }
  return steps;
}

function readMatchSide(raw: unknown): MatchSide {
  // A side that is not an object is kept as an empty one, so the check
  // reports it.
  const row = record(raw) ?? {};
  return { field: text(row.field) ?? '', amount: text(row.amount) ?? '' };
}

function readMatch(row: Record<string, unknown>, key: string): MatchDef {
  return optional({
    key, label: text(row.label), type: text(row.type) ?? '', amount: text(row.amount) ?? '',
    commitment: readMatchSide(row.commitment), fact: readMatchSide(row.fact),
  });
}

function readAllocation(row: Record<string, unknown>, key: string): AllocationDef {
  // A part that is missing is kept as an empty one, so the check reports it.
  return optional({
    key, label: text(row.label), from: text(row.from) ?? '', amount: text(row.amount) ?? '', to: text(row.to) ?? '',
    into: text(row.into) ?? '', share: text(row.share),
    // Places that are not a number read as -1, which the check reports.
    places: row.places === undefined ? undefined : typeof row.places === 'number' ? row.places : -1,
    ref: text(row.ref), lines: text(row.lines) ?? '',
  });
}

function readViewParams(raw: unknown): ViewParam[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  // Something that is not a list reads as no parameters, an entry that is
  // not a parameter as an empty one, and a type that is not text as its
  // JSON, so the check reports them instead of the view quietly reading
  // every record.
  if (!Array.isArray(raw)) return [];
  return raw.map((p) => {
    if (typeof p === 'string') return { key: p.trim() };
    const o = record(p) ?? {};
    return optional({
      key: text(o.key) ?? '', label: text(o.label),
      type: o.type === undefined ? undefined : typeof o.type === 'string' ? o.type.trim() : JSON.stringify(o.type),
    });
  });
}

function readView(row: Record<string, unknown>, key: string): ViewDef {
  const columns: Record<string, string> = {};
  // An expression that is not text is kept as an empty one, so the check
  // reports it instead of the column quietly going.
  for (const [name, expr] of Object.entries(record(row.columns) ?? {})) {
    if (name.trim()) columns[name.trim()] = typeof expr === 'string' ? expr.trim() : '';
  }
  return optional({
    key, label: text(row.label), type: text(row.type) ?? '', columns, where: text(row.where),
    order: readViewOrder(row.order), params: readViewParams(row.params), export: readViewExport(row.export),
  });
}

function readViewOrder(raw: unknown): ViewOrder[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  // Something that is not a list reads as an empty order, an entry that is
  // not a key as an empty column, and a `desc` that is not true or false is
  // kept as it is, so the check reports them instead of the order quietly
  // going or turning round.
  if (!Array.isArray(raw)) return [];
  return raw.map((c) => {
    if (typeof c === 'string') return { column: c.trim() };
    const o = record(c) ?? {};
    return optional({ column: text(o.column) ?? '', desc: o.desc === false ? undefined : o.desc as boolean | undefined });
  });
}

function readViewExport(raw: unknown): ViewExport | undefined {
  if (raw === undefined || raw === null) return undefined;
  // Something that is not an export reads as one with no columns, and an
  // entry that is not a column as an empty one, so the check reports them
  // instead of the export quietly going.
  const row = record(raw) ?? {};
  const columns = (Array.isArray(row.columns) ? row.columns : []).map((c) => {
    if (typeof c === 'string') return { column: c.trim() };
    const o = record(c) ?? {};
    return optional({ column: text(o.column) ?? '', name: text(o.name) });
  });
  const total = row.total === undefined ? undefined : record(row.total) ?? {};
  return optional({
    columns,
    // Places that are not a number read as -1, which the check reports.
    places: row.places === undefined ? undefined : typeof row.places === 'number' ? row.places : -1,
    total: total ? { label: text(total.label) ?? '', column: text(total.column) ?? '' } : undefined,
    after: readExportRows(row.after),
    before: readExportRows(row.before),
  });
}

function readExportRows(raw: unknown): ExportRow[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  // Something that is not a list reads as no rows, an entry that is not a
  // row as an empty one, and a value that is not text as an empty
  // expression, so the check reports them instead of the rows quietly going.
  if (!Array.isArray(raw)) return [];
  return raw.map((r) => {
    const o = record(r) ?? {};
    const values: Record<string, string> = {};
    for (const [name, expr] of Object.entries(record(o.values) ?? {})) {
      values[name.trim()] = typeof expr === 'string' ? expr.trim() : '';
    }
    return { label: text(o.label) ?? '', column: text(o.column) ?? '', values };
  });
}

function readClosing(row: Record<string, unknown>, key: string): ClosingDef {
  return optional({
    key, label: text(row.label), types: lines(row.types), role: text(row.role),
    workers: Array.isArray(row.workers) ? lines(row.workers).map((w) => w.toLowerCase()) : undefined,
    ai: row.ai === true ? true : undefined,
    requires: Array.isArray(row.requires) ? lines(row.requires) : undefined,
    views: Array.isArray(row.views) ? lines(row.views) : undefined,
  });
}

function readSubject(row: Record<string, unknown>, key: string): SubjectDef {
  // A link that is not an object is kept as an empty one, and a field of
  // `on` that is not text as an empty one, so the check reports them
  // instead of the subject quietly losing what ties it.
  const related = (Array.isArray(row.related) ? row.related : []).map((raw) => {
    const link = record(raw) ?? {};
    const on: Record<string, string> = {};
    for (const [field, other] of Object.entries(record(link.on) ?? {})) {
      if (field.trim()) on[field.trim()] = typeof other === 'string' ? other.trim() : '';
    }
    return optional({ type: text(link.type) ?? '', of: text(link.of), on });
  });
  return optional({
    key, label: text(row.label), type: text(row.type) ?? '',
    by: Array.isArray(row.by) ? lines(row.by) : undefined, related,
  });
}

function readScreenFilters(raw: unknown): ScreenFilter[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  // Something that is not a condition reads as one on no field, so the
  // check reports it instead of the screen quietly listing everything.
  if (!Array.isArray(raw)) return [{ field: '', is: [] }];
  return raw.map((one) => {
    const o = record(one) ?? {};
    const is = Array.isArray(o.is) ? o.is : o.is === undefined ? [] : [o.is];
    return { field: text(o.field) ?? '', is: is.map((v) => (typeof v === 'string' ? v : String(v))) };
  });
}

function readScreen(row: Record<string, unknown>, key: string): ScreenDef {
  const labels: Record<string, string> = {};
  for (const [name, label] of Object.entries(record(row.labels) ?? {})) {
    if (name.trim() && typeof label === 'string' && label.trim()) labels[name.trim()] = label.trim();
  }
  return optional({
    key, label: text(row.label), icon: text(row.icon), type: text(row.type), view: text(row.view), layout: text(row.layout),
    columns: Array.isArray(row.columns) ? lines(row.columns) : undefined,
    group: text(row.group), date: text(row.date), order: readViewOrder(row.order), filter: readScreenFilters(row.filter),
    metrics: row.metrics === undefined || row.metrics === null ? undefined
      : keyed(row.metrics, (m, k): ScreenMetric => optional({ key: k, label: text(m.label), sum: text(m.sum), filter: readScreenFilters(m.filter) })),
    totals: Array.isArray(row.totals) ? lines(row.totals) : undefined,
    labels: Object.keys(labels).length ? labels : undefined,
  });
}

/** Pure. Five cron fields, each `*`, numbers, ranges, lists and steps. Which
 *  times they name is the scheduler's to work out. */
const CRON_FIELD = /^(\*|\d{1,2}(-\d{1,2})?)(\/\d{1,2})?(,(\*|\d{1,2}(-\d{1,2})?)(\/\d{1,2})?)*$/;
function cronReadable(cron: string): boolean {
  const fields = cron.trim().split(/\s+/);
  return fields.length === 5 && fields.every((f) => CRON_FIELD.test(f));
}

const MAIL_ADDRESS = /^([^\s@]+@)?[^\s@]+\.[^\s@]+$/;

/** The check of an intake's trigger, as messages with `{intake}`. */
function triggerGaps(intake: IntakeDef, add: (message: string, values: Record<string, string | number>) => void): void {
  const t = intake.trigger;
  if (!t) return;
  const at = { intake: intake.key };
  if (!(TRIGGER_KINDS as readonly string[]).includes(t.on)) {
    add('Intake “{intake}” is started by “{on}”, which is not one of mail, webhook or schedule.', { ...at, on: t.on });
    return;
  }
  const others: Record<string, (keyof IntakeTrigger)[]> = {
    mail: ['cron', 'timezone', 'url'], webhook: ['from', 'subject', 'attachment', 'every', 'cron', 'timezone', 'url'], schedule: ['from', 'subject', 'attachment', 'every'],
  };
  for (const key of others[t.on]) {
    if (t[key] !== undefined) add('Intake “{intake}” is started by {on}, which takes no “{key}”.', { ...at, on: t.on, key });
  }
  if (t.on === 'mail') {
    if (intake.reads !== 'file') add('Intake “{intake}” is started by mail, so it must read a file (reads: file).', at);
    if (t.from === undefined && t.subject === undefined) add('Intake “{intake}” is started by mail and needs a sender or subject words, so it does not take in every mail.', at);
    if (t.from !== undefined && !MAIL_ADDRESS.test(t.from)) add('Intake “{intake}” is started by mail from “{from}”, which is not an address or a domain.', { ...at, from: t.from });
    if (t.subject !== undefined && /["()]/.test(t.subject)) add('Intake “{intake}” is started by mail whose subject words have quotes or brackets; leave them out.', at);
    if (t.attachment !== undefined && !(MAIL_PARTS as readonly string[]).includes(t.attachment)) {
      add('Intake “{intake}” reads “{part}” of a mail, which is not one of pdf, image, text, any or body.', { ...at, part: t.attachment });
    }
    if (t.every !== undefined && !(Number.isInteger(t.every) && t.every >= MAIL_EVERY.min && t.every <= MAIL_EVERY.max)) {
      add('Intake “{intake}” looks for mail every {every} minutes; use a whole number from 5 to 1440.', { ...at, every: t.every });
    }
  }
  if (t.on === 'schedule') {
    if (t.cron === undefined || !cronReadable(t.cron)) add('Intake “{intake}” is started on a schedule and needs five cron fields (minute hour day month weekday).', at);
    if (t.url === undefined || !/^https:\/\/[^\s/]+\.[^\s/]+/.test(t.url)) add('Intake “{intake}” is started on a schedule and needs the https address to fetch from.', at);
    if (t.timezone !== undefined && !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(t.timezone)) add('Intake “{intake}” has a time zone “{zone}” that is not an IANA name.', { ...at, zone: t.timezone });
  }
}

/** Reads a stored definition. Anything missing or malformed reads as empty,
 *  so a row written by an older or broken client still opens. A typed row
 *  without a key is dropped; a row with a key is kept as written, so the
 *  check can say what is wrong with it. */
export function readDefinition(raw: unknown): FunctionDefinition {
  const obj = record(raw) ?? {};
  const rawSections = record(obj.sections) ?? {};
  const sections = emptySections();
  for (const s of DEFINITION_SECTIONS) sections[s] = lines(rawSections[s]);
  return {
    contract: DEFINITION_CONTRACT,
    intent: typeof obj.intent === 'string' ? obj.intent : '',
    sections,
    types: keyed(obj.types, readType),
    norms: keyed(obj.norms, readNorm),
    intakes: keyed(obj.intakes, readIntake),
    approvals: keyed(obj.approvals, readApproval),
    norm_approvals: keyed(obj.norm_approvals, readNormApproval),
    matches: keyed(obj.matches, readMatch),
    allocations: keyed(obj.allocations, readAllocation),
    views: keyed(obj.views, readView),
    closings: keyed(obj.closings, readClosing),
    subjects: keyed(obj.subjects, readSubject),
    screens: keyed(obj.screens, readScreen),
  };
}

/** The definition with one section's lines replaced, blank lines dropped. */
export function withSection(def: FunctionDefinition, section: DefinitionSection, next: readonly string[]): FunctionDefinition {
  return { ...def, sections: { ...def.sections, [section]: lines([...next]) } };
}

/** The rule in effect on a day (`yyyy-MM-dd`): of the versions with this
 *  key, the one whose days include it. */
export function normOn(def: FunctionDefinition, key: string, day: string): NormDef | null {
  const at = dayOf(day);
  if (at == null) return null;
  return def.norms.find((n) => n.key === key && span(n).from <= at && at <= span(n).to) ?? null;
}

const span = (n: NormDef) => ({
  from: n.valid_from ? dayOf(n.valid_from) ?? -Infinity : -Infinity,
  to: n.valid_to ? dayOf(n.valid_to) ?? Infinity : Infinity,
});

/** The approval new versions of a rule go through, or null when the rule
 *  changes only with the definition. */
export function normApprovalOf(def: FunctionDefinition, key: string): NormApprovalDef | null {
  return def.norm_approvals.find((a) => a.norm === key && a.steps.length > 0) ?? null;
}

/** The day before a calendar day (`yyyy-MM-dd`). */
function dayBefore(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The definition with an approved version of a rule among the rule's
 * versions: numbered after the last, and the version in effect with no end
 * when it starts (one that began before it) ended the day before, so the
 * two follow each other. What overlaps after that is the check's to
 * report (definitionErrors). The ledger does the same when the last step
 * of the version's approval is approved
 * (supabase/migrations/…_sustainment_norm_proposals.sql).
 */
export function withNormVersion(def: FunctionDefinition, norm: NormDef): FunctionDefinition {
  const versions = def.norms.filter((n) => n.key === norm.key);
  const version = versions.reduce((m, n) => Math.max(m, Number.isInteger(n.version) ? n.version : 0), 0) + 1;
  const from = norm.valid_from === undefined ? null : dayOf(norm.valid_from);
  const norms = def.norms.map((n) => {
    if (n.key !== norm.key || n.valid_to !== undefined || from == null || norm.valid_from === undefined) return n;
    return span(n).from < from ? { ...n, valid_to: dayBefore(norm.valid_from) } : n;
  });
  return { ...def, norms: [...norms, { ...norm, version }] };
}

// --- the check ----------------------------------------------------------

/** Functions an expression can call on its own, CEL's and the aggregates
 *  §9.4 adds. Only those the ledger works out (`Evaluator.call`): a
 *  definition that calls any other is not published, so it never stands
 *  with values the ledger cannot give (a test calls each one). */
export const EXPRESSION_FUNCTIONS: ReadonlySet<string> = new Set([
  'size', 'int', 'double', 'string', 'bool', 'dyn', 'has',
  'sum', 'count', 'min', 'max', 'avg', 'abs', 'round', 'floor', 'ceil',
  // Calendar days (yyyy-MM-dd): a day some days, months or years on (a day
  // the month does not have becomes its last day), and the days from one
  // day to another.
  'addDays', 'addMonths', 'addYears', 'daysBetween',
  // Times (yyyy-MM-dd HH:mm, ISO 8601) and lengths of time: the minutes from
  // one time to another, a time some minutes or hours on, and a quantity cut
  // down to a whole number of steps.
  'minutesBetween', 'addMinutes', 'floorTo',
  // Of a type's records (or a list of them), those confirmed: a claim
  // nobody has approved yet is not counted (`sum(confirmed(credit).map(…))`).
  'confirmed',
]);
/** How many values a function takes, for those that take a set number. */
const ARITY = new Map([
  ['addDays', 2], ['addMonths', 2], ['addYears', 2], ['daysBetween', 2],
  ['minutesBetween', 2], ['addMinutes', 2], ['floorTo', 2], ['confirmed', 1],
]);
/** Functions called on a value (`x.contains(y)`), with how many values each
 *  takes. Like EXPRESSION_FUNCTIONS, only those the ledger works out. The
 *  calendar ones read the day a value is written on (a day, or a time's
 *  day as written): the year, the month from 1 (January) to 12, the day of
 *  the month from 1, and the day of the week from 0 (Sunday) to 6
 *  (Saturday). */
export const EXPRESSION_METHODS: ReadonlyMap<string, number> = new Map([
  ['size', 0], ['contains', 1], ['startsWith', 1], ['endsWith', 1],
  ['getFullYear', 0], ['getMonth', 0], ['getDayOfMonth', 0], ['getDayOfWeek', 0],
]);
/** CEL's macros: the first argument names each item of the list. */
const MACROS = new Set(['all', 'exists', 'exists_one', 'filter', 'map']);

/** What a name in an expression stands for. `field` marks a field of the
 *  record the expression is worked out on, which `has` can take by name. */
type Binding =
  | { k: 'collection'; type: TypeDef }
  | { k: 'record'; type: TypeDef; field?: true }
  | { k: 'norm'; key: string }
  | { k: 'value'; field?: true }
  /** The rows of a view (an export's last rows read them), and one of them. */
  | { k: 'rows'; columns: ReadonlySet<string> }
  | { k: 'row'; columns: ReadonlySet<string> };

const VALUE: Binding = { k: 'value' };
const DECIMAL = /^-?\d+(\.\d+)?$/;
const CURRENCY = /^[A-Z]{3}$/;

const IDENT_RULE = 'letters, digits and _, starting with a letter';

/** A day's written form split into its tokens — yyyy, MM, M, dd, d, and
 *  anything that is not a letter between them — or null unless it uses
 *  each of year, month and day once. The ledger's intake reads days with
 *  the same tokens (supabase/functions/_shared/sustainment/sustainmentLedger.ts). */
function dateFormatTokens(format: string): string[] | null {
  const tokens = format.match(/yyyy|MM?|dd?|[^A-Za-z]/g) ?? [];
  if (tokens.join('') !== format) return null;
  const count = (re: RegExp) => tokens.filter((t) => re.test(t)).length;
  return count(/^yyyy$/) === 1 && count(/^MM?$/) === 1 && count(/^dd?$/) === 1 ? tokens : null;
}

/** Everything that keeps the typed part of a definition from being read by
 *  the kernel. Empty when it can be published. */
export function definitionErrors(def: FunctionDefinition): DefinitionGap[] {
  const gaps: DefinitionGap[] = [];
  const add = (message: string, values: Record<string, string | number>) => gaps.push({ message, values });
  const types = new Map<string, TypeDef>();

  for (const type of def.types) {
    if (!isIdentifier(type.key)) add(`The name of type “{type}” must use ${IDENT_RULE}.`, { type: type.key });
    if (types.has(type.key)) add('Two types are named “{type}”.', { type: type.key });
    else types.set(type.key, type);
    if (!(REA_KINDS as readonly string[]).includes(type.kind)) {
      add('Type “{type}” must be one of: {kinds}.', { type: type.key, kinds: REA_KINDS.join(', ') });
    }
  }

  for (const type of def.types) {
    const seen = new Set<string>();
    for (const f of type.fields) {
      const values = { type: type.key, field: f.key };
      if (!isIdentifier(f.key)) add(`The name of field “{type}.{field}” must use ${IDENT_RULE}.`, values);
      if (seen.has(f.key)) add('Type “{type}” has two fields named “{field}”.', values);
      seen.add(f.key);
      if (!(FIELD_TYPES as readonly string[]).includes(f.type)) {
        add('Field “{type}.{field}” must be one of: {fieldTypes}.', { ...values, fieldTypes: FIELD_TYPES.join(', ') });
      }
      if (f.type === 'money' && f.currency !== undefined && !CURRENCY.test(f.currency)) {
        add('Field “{type}.{field}” has a currency that is not a three-letter code.', values);
      }
      if (f.type === 'quantity') {
        const units = f.units ?? [];
        if (f.unit && f.units !== undefined) add('Field “{type}.{field}” has one unit (unit) and a list of units (units); give it one of them.', values);
        else if (!f.unit && units.length === 0) add('Field “{type}.{field}” is a quantity and needs a unit, or the units its values may be in.', values);
        const dupe = units.find((u, i) => units.indexOf(u) !== i);
        if (dupe) add('Field “{type}.{field}” lists unit “{unit}” twice.', { ...values, unit: dupe });
      }
      if (f.type === 'choice') {
        const options = f.options ?? [];
        if (options.length === 0) add('Field “{type}.{field}” needs at least one choice.', values);
        const dupe = options.find((o, i) => options.indexOf(o) !== i);
        if (dupe) add('Field “{type}.{field}” lists “{option}” twice.', { ...values, option: dupe });
      }
      if (f.format !== undefined && !(f.type === 'text' && (FIELD_FORMATS as readonly string[]).includes(f.format))) {
        add('Field “{type}.{field}” is shown as “{format}”; only text takes a format, one of {formats}.', { ...values, format: f.format, formats: FIELD_FORMATS.join(', ') });
      }
      if (f.type === 'ref' && !(f.ref && types.has(f.ref))) {
        add('Field “{type}.{field}” refers to “{ref}”, which is not a type.', { ...values, ref: f.ref ?? '' });
      }
    }
    if (type.title !== undefined && !seen.has(type.title)) {
      add('Type “{type}” is called by “{field}”, which is not one of its fields.', { type: type.key, field: type.title });
    }
  }

  const normKeys = new Set(def.norms.map((n) => n.key));
  const versions = new Map<string, NormDef[]>();
  const refersTo = new Map<string, Set<string>>();
  /** `type.field` → the rule that fills it. */
  const derivedBy = new Map<string, string>();
  /** Rule → the fields of its type its expression names. */
  const fieldsUsed = new Map<string, { type: string; names: Set<string> }>();

  for (const norm of def.norms) {
    const rule = norm.key;
    if (!isIdentifier(rule)) add(`The name of rule “{rule}” must use ${IDENT_RULE}.`, { rule });
    if (types.has(rule)) add('Rule “{rule}” has the same name as a type.', { rule });
    if (!Number.isInteger(norm.version) || norm.version < 1) add('Rule “{rule}” needs a version that is a whole number from 1.', { rule });
    const same = versions.get(rule) ?? [];
    if (same.some((n) => n.version === norm.version)) add('Rule “{rule}” has two versions numbered {version}.', { rule, version: norm.version });
    same.push(norm);
    versions.set(rule, same);

    if (norm.expr === undefined && norm.value === undefined) add('Rule “{rule}” needs an expression or a value.', { rule });
    const v = norm.value;
    if (v !== undefined && typeof v === 'object') {
      if (!DECIMAL.test(v.amount)) add('Rule “{rule}” has an amount that is not a number.', { rule });
      if ('currency' in v && !CURRENCY.test(v.currency)) add('Rule “{rule}” has a currency that is not a three-letter code.', { rule });
      if ('unit' in v && !v.unit) add('Rule “{rule}” has a quantity without a unit.', { rule });
    }
    if (norm.per !== undefined && !(NORM_PERIODS as readonly string[]).includes(norm.per)) {
      add('Rule “{rule}” must repeat per one of: {periods}.', { rule, periods: NORM_PERIODS.join(', ') });
    }
    const from = norm.valid_from === undefined ? null : dayOf(norm.valid_from);
    const to = norm.valid_to === undefined ? null : dayOf(norm.valid_to);
    if (norm.valid_from !== undefined && from == null) add('Rule “{rule}” starts on a day that is not a calendar day (yyyy-MM-dd).', { rule });
    if (norm.valid_to !== undefined && to == null) add('Rule “{rule}” ends on a day that is not a calendar day (yyyy-MM-dd).', { rule });
    if (from != null && to != null && to < from) add('Rule “{rule}” ends before it starts.', { rule });

    const on = norm.on === undefined ? undefined : types.get(norm.on);
    if (norm.on !== undefined && !on) add('Rule “{rule}” is checked on “{on}”, which is not a type.', { rule, on: norm.on });
    if (norm.refuse && norm.on === undefined) add('Rule “{rule}” refuses claims, so it needs the type it is checked on (on).', { rule });
    if (norm.derive !== undefined) {
      const field = on?.fields.find((f) => f.key === norm.derive);
      if (norm.on === undefined || norm.expr === undefined) {
        add('Rule “{rule}” fills “{field}”, so it needs the type it is checked on (on) and an expression.', { rule, field: norm.derive });
      } else if (on && !field) {
        add('Rule “{rule}” fills “{field}”, which is not a field of {type}.', { rule, field: norm.derive, type: on.key });
      } else if (field?.type === 'ref') {
        add('Rule “{rule}” fills “{field}”, a reference, which a rule cannot work out.', { rule, field: norm.derive });
      }
      if (on) {
        const slot = `${on.key}.${norm.derive}`;
        const other = derivedBy.get(slot);
        if (other !== undefined && other !== rule) add('Rules “{a}” and “{b}” both fill “{field}”.', { a: other, b: rule, field: slot });
        else derivedBy.set(slot, rule);
      }
    }

    if (norm.expr !== undefined) {
      const parsed = parseExpression(norm.expr);
      if (!parsed.ok) {
        add('The expression of rule “{rule}” cannot be read at character {at}: {error}', { rule, at: parsed.at + 1, error: parsed.error });
        continue;
      }
      const scope = new Map<string, Binding>();
      for (const t of types.values()) scope.set(t.key, { k: 'collection', type: t });
      for (const key of normKeys) if (!types.has(key)) scope.set(key, { k: 'norm', key });
      if (on) for (const f of on.fields) scope.set(f.key, fieldBinding(f, types));
      const used = new Set<string>();
      try {
        checkExpr(parsed.expr, scope, types, used, (message, values) => add(message, { rule, ...values }));
      } catch (e) {
        // A long chain such as `a + a + …` is deep without nesting; the
        // check says so rather than failing the save that reads it.
        if (!(e instanceof RangeError)) throw e;
        add('The expression of rule “{rule}” is too long a chain to check; split it into rules.', { rule });
      }
      const edges = refersTo.get(rule) ?? new Set<string>();
      for (const u of used) edges.add(u);
      refersTo.set(rule, edges);
      if (on) fieldsUsed.set(rule, { type: on.key, names: identNames(parsed.expr) });
    }
  }

  // A rule that reads a field another rule fills waits on that rule, so a
  // circle through filled fields never finishes either.
  for (const [rule, { type, names }] of fieldsUsed) {
    for (const name of names) {
      const filler = derivedBy.get(`${type}.${name}`);
      if (filler !== undefined) refersTo.set(rule, (refersTo.get(rule) ?? new Set<string>()).add(filler));
    }
  }

  for (const [rule, same] of versions) {
    const sorted = [...same].sort((a, b) => span(a).from - span(b).from);
    for (let i = 1; i < sorted.length; i++) {
      if (span(sorted[i]).from <= span(sorted[i - 1]).to) {
        add('Versions {a} and {b} of rule “{rule}” are in effect on the same days.', { rule, a: sorted[i - 1].version, b: sorted[i].version });
      }
    }
  }

  const circle = findCircle(refersTo);
  if (circle) add('Rules {rules} refer to each other in a circle, so they never finish.', { rules: circle.join(' → ') });

  const intakeKeys = new Set<string>();
  for (const intake of def.intakes) {
    const at = { intake: intake.key };
    if (!isIdentifier(intake.key)) add(`The name of intake “{intake}” must use ${IDENT_RULE}.`, at);
    if (intakeKeys.has(intake.key)) add('Two intakes are named “{intake}”.', at);
    intakeKeys.add(intake.key);
    if (intake.reads !== undefined && !(INTAKE_READS as readonly string[]).includes(intake.reads)) {
      add('Intake “{intake}” reads “{reads}”, which is not one of rows or file.', { ...at, reads: intake.reads });
    }
    const readsFile = intake.reads === 'file';
    if (readsFile && intake.row_key !== undefined) {
      add('Intake “{intake}” reads a file, which is told apart by its own content; leave out row_key.', at);
    }
    if (intake.on_change !== undefined) {
      if (readsFile) add('Intake “{intake}” reads a file, and a changed file is another file; leave out on_change.', at);
      else if (!(INTAKE_ON_CHANGE as readonly string[]).includes(intake.on_change)) {
        add('Intake “{intake}” handles a changed row by “{on_change}”, which is not one of skip or restate.', { ...at, on_change: intake.on_change });
      }
    }
    if (intake.currency !== undefined && !CURRENCY.test(intake.currency)) add('Intake “{intake}” has a currency that is not a three-letter code.', at);
    if (intake.decimal !== undefined && intake.decimal !== '.' && intake.decimal !== ',') {
      add('Intake “{intake}” must write amounts with “.” or “,” as the decimal mark.', at);
    }
    if (intake.date_format !== undefined && !dateFormatTokens(intake.date_format)) {
      add('Intake “{intake}” has a date format that does not use each of yyyy, MM and dd once.', at);
    }
    triggerGaps(intake, add);
    const type = types.get(intake.type);
    if (!type) {
      add('Intake “{intake}” reads into “{type}”, which is not a type.', { ...at, type: intake.type });
      continue;
    }
    const read = Object.keys(intake.columns);
    if (read.length === 0) add('Intake “{intake}” needs at least one column to read.', at);
    for (const key of read) {
      const unitOf = unitColumnOf(key);
      if (unitOf !== null) {
        // `qty.unit`: the column holding the unit of `qty`'s amount, for a
        // quantity whose values carry their own unit.
        const field = type.fields.find((f) => f.key === unitOf);
        const values = { ...at, type: type.key, field: unitOf };
        if (readsFile) add('Intake “{intake}” reads a file, which gives a quantity’s unit with its amount; leave out “{field}.unit”.', values);
        else if (!field || field.type !== 'quantity' || field.unit) add('Intake “{intake}” reads a unit for “{field}”, which is not a quantity field of {type} with a list of units.', values);
        else if (!read.includes(unitOf)) add('Intake “{intake}” reads the unit of “{field}” but not its amount.', values);
        if (!intake.columns[key]) add('Intake “{intake}” reads “{field}” from no column.', { ...values, field: key });
        continue;
      }
      const field = type.fields.find((f) => f.key === key);
      const values = { ...at, type: type.key, field: key };
      if (!field) {
        add('Intake “{intake}” reads into “{field}”, which is not a field of {type}.', values);
        continue;
      }
      if (!intake.columns[key]) add('Intake “{intake}” reads “{field}” from no column.', values);
      if (field.type === 'money' && field.currency === undefined && intake.currency === undefined) {
        add('Intake “{intake}” reads an amount into “{field}” and needs a currency for it.', values);
      }
    }
    if (!readsFile && intake.row_key !== undefined && intake.row_key.length === 0) add('Intake “{intake}” needs at least one field to tell rows apart.', at);
    for (const key of readsFile ? [] : intake.row_key ?? []) {
      // A unit column is part of its quantity's value, not a field of its own.
      if (unitColumnOf(key) !== null) add('Intake “{intake}” tells rows apart by “{field}”, a unit column; use the quantity “{quantity}”, whose value holds its unit.', { ...at, field: key, quantity: unitColumnOf(key) ?? '' });
      else if (!read.includes(key)) add('Intake “{intake}” tells rows apart by “{field}”, which it does not read.', { ...at, field: key });
    }
    if (intake.occurred !== undefined) {
      const field = type.fields.find((f) => f.key === intake.occurred);
      if (!field || !read.includes(field.key) || (field.type !== 'date' && field.type !== 'datetime')) {
        add('Intake “{intake}” takes the day it happened from “{field}”, which is not a date it reads.', { ...at, field: intake.occurred });
      }
    }
  }

  const approvalKeys = new Set<string>();
  const approvedTypes = new Set<string>();
  for (const approval of def.approvals) {
    const at = { approval: approval.key };
    if (!isIdentifier(approval.key)) add(`The name of approval “{approval}” must use ${IDENT_RULE}.`, at);
    if (approvalKeys.has(approval.key)) add('Two approvals are named “{approval}”.', at);
    approvalKeys.add(approval.key);
    if (!types.has(approval.type)) add('Approval “{approval}” confirms “{type}”, which is not a type.', { ...at, type: approval.type });
    else if (approvedTypes.has(approval.type)) add('Two approvals confirm type “{type}”; give it one, with its steps in order.', { type: approval.type });
    approvedTypes.add(approval.type);
    if (approval.steps.length === 0) add('Approval “{approval}” needs at least one step.', at);
    if (approval.steps.length > MAX_APPROVAL_STEPS) add('Approval “{approval}” has more than {max} steps.', { ...at, max: MAX_APPROVAL_STEPS });
    // One person confirms one step of a claim, so two steps left to the
    // same one person could never both be confirmed.
    const soleOf = new Map<string, number>();
    approval.steps.forEach((step, i) => {
      const sole = step.role === undefined && step.workers?.length === 1 ? step.workers[0] : undefined;
      if (sole === undefined) return;
      const first = soleOf.get(sole);
      if (first !== undefined) add('Steps {a} and {b} of approval “{approval}” leave it to the same one person, who confirms only one step.', { ...at, a: first, b: i + 1 });
      else soleOf.set(sole, i + 1);
    });
    approval.steps.forEach((step, i) => {
      const values = { ...at, step: i + 1 };
      if (step.role !== undefined && !(APPROVAL_ROLES as readonly string[]).includes(step.role)) {
        add('Step {step} of approval “{approval}” is for “{role}”, which is not owner or member.', { ...values, role: step.role });
      }
      if (step.role === undefined && !step.workers?.length) {
        add('Step {step} of approval “{approval}” names nobody to confirm it: give it a role or Workers.', values);
      }
      for (const worker of step.workers ?? []) {
        if (!WORKER_ID.test(worker)) add('Step {step} of approval “{approval}” names “{worker}”, which is not a Worker id.', { ...values, worker });
      }
      for (const who of step.not_by ?? []) {
        if (!(STEP_NOT_BY as readonly string[]).includes(who)) add('Step {step} of approval “{approval}” keeps “{who}” from confirming it, which is not claimant.', { ...values, who });
      }
      // A claim that one person stated would wait at the step with nobody
      // left to confirm it, and nobody asked.
      if (step.not_by?.includes('claimant') && step.role === undefined && new Set(step.workers).size === 1) {
        add('Step {step} of approval “{approval}” keeps the claimant out but names only one person, so a claim they state could never be confirmed; name more people or a role.', values);
      }
      if (step.when !== undefined) {
        // Checked as a rule on the type is: its syntax, and that each name
        // is a field of the type, a rule or a type. The messages are the
        // rule's, said of the step.
        const said = (message: string, v: Record<string, string | number>) =>
          add(message.replace('The expression of rule “{rule}”', 'The condition of step {step} of approval “{approval}”')
            .replace('Rule “{rule}”', 'The condition of step {step} of approval “{approval}”'), { ...values, ...v });
        const parsed = parseExpression(step.when);
        if (!parsed.ok) {
          said('The expression of rule “{rule}” cannot be read at character {at}: {error}', { at: parsed.at + 1, error: parsed.error });
          return;
        }
        const scope = new Map<string, Binding>();
        for (const t of types.values()) scope.set(t.key, { k: 'collection', type: t });
        for (const key of normKeys) if (!types.has(key)) scope.set(key, { k: 'norm', key });
        const on = types.get(approval.type);
        if (on) for (const f of on.fields) scope.set(f.key, fieldBinding(f, types));
        // Whether the claim corrects a confirmed record, and that record.
        const named = identNames(parsed.expr);
        for (const name of STEP_NAMES) {
          if (named.has(name) && on?.fields.some((f) => f.key === name)) {
            add('The condition of step {step} of approval “{approval}” reads “{name}” as what the claim corrects, and {type} has a field of that name; rename the field.', { ...values, name, type: on.key });
          }
        }
        scope.set('corrects', VALUE);
        if (on) scope.set('was', { k: 'record', type: on });
        try {
          checkExpr(parsed.expr, scope, types, new Set<string>(), said);
        } catch (e) {
          if (!(e instanceof RangeError)) throw e;
          said('The expression of rule “{rule}” is too long a chain to check; split it into rules.', {});
        }
      }
    });
    // Who may cancel a confirmed claim: named as a step's people are.
    const reversal = approval.reversal;
    if (reversal) {
      if (reversal.role !== undefined && !(APPROVAL_ROLES as readonly string[]).includes(reversal.role)) {
        add('Approval “{approval}” lets “{role}” cancel a confirmed claim, which is not owner or member.', { ...at, role: reversal.role });
      }
      if (reversal.role === undefined && !reversal.workers?.length) {
        add('Approval “{approval}” limits who cancels a confirmed claim but names nobody: give it a role or Workers.', at);
      }
      for (const worker of reversal.workers ?? []) {
        if (!WORKER_ID.test(worker)) add('Approval “{approval}” lets “{worker}” cancel a confirmed claim, which is not a Worker id.', { ...at, worker });
      }
    }
  }

  // Who approves a rule's new versions: an approval's steps, for a rule.
  const normApprovalKeys = new Set<string>();
  const approvedNorms = new Set<string>();
  for (const approval of def.norm_approvals) {
    const at = { approval: approval.key };
    if (!isIdentifier(approval.key)) add(`The name of rule approval “{approval}” must use ${IDENT_RULE}.`, at);
    if (normApprovalKeys.has(approval.key)) add('Two rule approvals are named “{approval}”.', at);
    normApprovalKeys.add(approval.key);
    if (!normKeys.has(approval.norm)) add('Rule approval “{approval}” approves versions of “{rule}”, which is not a rule.', { ...at, rule: approval.norm });
    else if (approvedNorms.has(approval.norm)) add('Two rule approvals approve versions of rule “{rule}”; give it one, with its steps in order.', { rule: approval.norm });
    approvedNorms.add(approval.norm);
    if (approval.steps.length === 0) add('Rule approval “{approval}” needs at least one step.', at);
    if (approval.steps.length > MAX_APPROVAL_STEPS) add('Rule approval “{approval}” has more than {max} steps.', { ...at, max: MAX_APPROVAL_STEPS });
    // One person approves one step of a version.
    const soleOf = new Map<string, number>();
    approval.steps.forEach((step, i) => {
      const people = new Set(step.workers);
      const sole = step.role === undefined && people.size === 1 ? [...people][0] : undefined;
      if (sole === undefined) return;
      const first = soleOf.get(sole);
      if (first !== undefined) add('Steps {a} and {b} of rule approval “{approval}” leave it to the same one person, who approves only one step.', { ...at, a: first, b: i + 1 });
      else soleOf.set(sole, i + 1);
    });
    approval.steps.forEach((step, i) => {
      const values = { ...at, step: i + 1 };
      if (step.role !== undefined && !(APPROVAL_ROLES as readonly string[]).includes(step.role)) {
        add('Step {step} of rule approval “{approval}” is for “{role}”, which is not owner or member.', { ...values, role: step.role });
      }
      if (step.role === undefined && !step.workers?.length) {
        add('Step {step} of rule approval “{approval}” names nobody to approve it: give it a role or Workers.', values);
      }
      for (const worker of step.workers ?? []) {
        if (!WORKER_ID.test(worker)) add('Step {step} of rule approval “{approval}” names “{worker}”, which is not a Worker id.', { ...values, worker });
      }
      for (const who of step.not_by ?? []) {
        if (!(STEP_NOT_BY as readonly string[]).includes(who)) add('Step {step} of rule approval “{approval}” keeps “{who}” from approving it, which is not claimant.', { ...values, who });
      }
      if (step.not_by?.includes('claimant') && step.role === undefined && new Set(step.workers).size === 1) {
        add('Step {step} of rule approval “{approval}” keeps whoever proposed the version out but names only one person, so a version they propose could never be approved; name more people or a role.', values);
      }
      if (step.when !== undefined) {
        add('Step {step} of rule approval “{approval}” has a condition; every version of a rule goes through every step, so leave it out.', values);
      }
    });
  }

  const matchKeys = new Set<string>();
  const matchedTypes = new Set<string>();
  for (const match of def.matches) {
    const at = { match: match.key };
    if (!isIdentifier(match.key)) add(`The name of match “{match}” must use ${IDENT_RULE}.`, at);
    if (matchKeys.has(match.key)) add('Two matches are named “{match}”.', at);
    matchKeys.add(match.key);
    const type = types.get(match.type);
    if (!type) {
      add('Match “{match}” keeps its matches in “{type}”, which is not a type.', { ...at, type: match.type });
      continue;
    }
    if (matchedTypes.has(type.key)) add('Two matches keep their matches in type “{type}”; give each match its own type.', { type: type.key });
    matchedTypes.add(type.key);
    const amount = type.fields.find((f) => f.key === match.amount);
    const amountOk = !!amount && (amount.type === 'money' || amount.type === 'quantity');
    if (!amountOk) {
      add('Match “{match}” takes the matched amount from “{field}”, which is not a money or quantity field of {type}.', { ...at, field: match.amount, type: type.key });
    }
    if (match.commitment.field && match.commitment.field === match.fact.field) {
      add('Match “{match}” uses “{field}” for both sides.', { ...at, field: match.fact.field });
    }
    for (const side of ['commitment', 'fact'] as const) {
      const s = match[side];
      const values = { ...at, side, field: s.field, type: type.key };
      const ref = type.fields.find((f) => f.key === s.field);
      if (!ref || ref.type !== 'ref') {
        add('Match “{match}” finds its {side} through “{field}”, which is not a reference field of {type}.', values);
        continue;
      }
      const target = ref.ref ? types.get(ref.ref) : undefined;
      if (!target) continue;
      if (target.key === type.key) add('Match “{match}” has its {side} in its own type {type}.', values);
      const whole = target.fields.find((f) => f.key === s.amount);
      if (!whole || (whole.type !== 'money' && whole.type !== 'quantity')) {
        add('Match “{match}” reads the {side}’s amount from “{amount}”, which is not a money or quantity field of {target}.', { ...values, amount: s.amount, target: target.key });
        continue;
      }
      if (amount && amountOk && (whole.type !== amount.type
        || (whole.type === 'money' && whole.currency !== undefined && amount.currency !== undefined && whole.currency !== amount.currency)
        || (whole.type === 'quantity' && !sharesUnit(whole, amount)))) {
        add('Match “{match}” matches {type}.{field} against {target}.{amount}, which are not the same kind of amount.', { ...values, field: amount.key, amount: whole.key, target: target.key });
      }
    }
  }

  const allocationKeys = new Set<string>();
  const lineTypes = new Map(def.allocations.map((a) => [a.to, a.key]));
  for (const a of def.allocations) {
    const at = { allocation: a.key };
    if (!isIdentifier(a.key)) add(`The name of allocation “{allocation}” must use ${IDENT_RULE}.`, at);
    if (allocationKeys.has(a.key)) add('Two allocations are named “{allocation}”.', at);
    allocationKeys.add(a.key);
    const from = types.get(a.from);
    const to = types.get(a.to);
    if (!from) add('Allocation “{allocation}” splits “{type}”, which is not a type.', { ...at, type: a.from });
    if (!to) add('Allocation “{allocation}” splits into “{type}”, which is not a type.', { ...at, type: a.to });
    if (from && to && from.key === to.key) add('Allocation “{allocation}” splits {type} into its own type.', { ...at, type: from.key });
    // A line is part of the record it splits, not a record of its own, so it is not split again.
    const nested = lineTypes.get(a.from);
    if (from && nested !== undefined) add('Allocation “{allocation}” splits {type}, whose records are lines of allocation “{other}”.', { ...at, type: a.from, other: nested });
    const whole = from?.fields.find((f) => f.key === a.amount);
    if (from && (!whole || (whole.type !== 'money' && whole.type !== 'quantity'))) {
      add('Allocation “{allocation}” splits “{field}”, which is not a money or quantity field of {type}.', { ...at, field: a.amount, type: from.key });
    }
    const part = to?.fields.find((f) => f.key === a.into);
    if (to && (!part || (part.type !== 'money' && part.type !== 'quantity'))) {
      add('Allocation “{allocation}” puts each part into “{field}”, which is not a money or quantity field of {type}.', { ...at, field: a.into, type: to.key });
    } else if (whole && part && (whole.type === 'money' || whole.type === 'quantity') && (whole.type !== part.type
      || (whole.type === 'money' && whole.currency !== undefined && part.currency !== undefined && whole.currency !== part.currency)
      || (whole.type === 'quantity' && !sharesUnit(whole, part)))) {
      add('Allocation “{allocation}” splits {from}.{amount} into {to}.{into}, which are not the same kind of amount.', { ...at, from: a.from, amount: whole.key, to: a.to, into: part.key });
    }
    if (a.places !== undefined && !(Number.isInteger(a.places) && a.places >= 0 && a.places <= 12)) {
      add('Allocation “{allocation}” rounds to {places} places; use a whole number from 0 to 12.', { ...at, places: a.places });
    }
    if (to && a.share !== undefined && to.fields.find((f) => f.key === a.share)?.type !== 'number') {
      add('Allocation “{allocation}” reads each line’s part of the whole from “{field}”, which is not a number field of {type}.', { ...at, field: a.share, type: to.key });
    }
    if (to && a.ref !== undefined) {
      const ref = to.fields.find((f) => f.key === a.ref);
      if (!ref || ref.type !== 'ref' || ref.ref !== a.from) add('Allocation “{allocation}” points each line at the record through “{field}”, which is not a reference of {type} to {from}.', { ...at, field: a.ref, type: to.key, from: a.from });
    }
    if (!a.lines) {
      add('Allocation “{allocation}” needs the expression that gives its lines.', at);
      continue;
    }
    // Checked as a rule on `from` is; the messages are the rule's, said of the allocation.
    const said = (message: string, v: Record<string, string | number>) =>
      add(message.replace('The expression of rule “{rule}”', 'The lines of allocation “{allocation}”').replace('Rule “{rule}”', 'The lines of allocation “{allocation}”'), { ...at, ...v });
    const parsed = parseExpression(a.lines);
    if (!parsed.ok) {
      said('The expression of rule “{rule}” cannot be read at character {at}: {error}', { at: parsed.at + 1, error: parsed.error });
      continue;
    }
    const scope = new Map<string, Binding>();
    for (const t of types.values()) scope.set(t.key, { k: 'collection', type: t });
    for (const key of normKeys) if (!types.has(key)) scope.set(key, { k: 'norm', key });
    if (from) for (const f of from.fields) scope.set(f.key, fieldBinding(f, types));
    try {
      checkExpr(parsed.expr, scope, types, new Set<string>(), said);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      said('The expression of rule “{rule}” is too long a chain to check; split it into rules.', {});
    }
    // The keys a map literal gives are fields of the line's type (the reference is the ledger's to fill).
    if (to) {
      const keys: string[] = [];
      const walk = (e: Expr): void => {
        if (e.k === 'map') for (const { key, value } of e.entries) { if (key.k === 'lit' && typeof key.value === 'string') keys.push(key.value); walk(value); }
        else if (e.k === 'list') e.items.forEach(walk);
        else if (e.k === 'cond') { walk(e.then); walk(e.otherwise); }
        else if (e.k === 'call' && e.fn === 'map' && e.args.length > 1) walk(e.args[e.args.length - 1]);
      };
      walk(parsed.expr);
      for (const key of new Set(keys)) {
        if (!to.fields.some((f) => f.key === key)) add('The lines of allocation “{allocation}” give “{field}”, which is not a field of {type}.', { ...at, field: key, type: to.key });
        else if (key === a.ref) add('The lines of allocation “{allocation}” give “{field}”, the reference the ledger fills.', { ...at, field: key });
      }
    }
  }

  const viewKeys = new Set<string>();
  for (const view of def.views) {
    const at = { view: view.key };
    if (!isIdentifier(view.key)) add(`The name of view “{view}” must use ${IDENT_RULE}.`, at);
    if (viewKeys.has(view.key)) add('Two views are named “{view}”.', at);
    viewKeys.add(view.key);
    const type = types.get(view.type);
    if (!type) {
      add('View “{view}” reads “{type}”, which is not a type.', { ...at, type: view.type });
      continue;
    }
    for (const name of VIEW_NAMES) {
      if (type.fields.some((f) => f.key === name)) add('View “{view}” uses “{name}” for its own value, and {type} has a field of that name; rename the field.', { ...at, name, type: type.key });
    }
    // A parameter is a name its expressions read, so it may not stand for
    // anything else they could mean.
    const params = view.params ?? [];
    if (view.params && params.length === 0) add('The parameters of view “{view}” need at least one parameter.', at);
    const paramKeys = new Set<string>();
    for (const p of params) {
      const atParam = { ...at, param: p.key };
      if (!isIdentifier(p.key)) add(`The name of parameter “{param}” of view “{view}” must use ${IDENT_RULE}.`, atParam);
      else if (paramKeys.has(p.key)) add('View “{view}” has two parameters named “{param}”.', atParam);
      else if ((VIEW_NAMES as readonly string[]).includes(p.key) || (EXPORT_ROW_NAMES as readonly string[]).includes(p.key)) add('Parameter “{param}” of view “{view}” has the name of a value the view gives; rename it.', atParam);
      else if (type.fields.some((f) => f.key === p.key)) add('Parameter “{param}” of view “{view}” has the name of a field of {type}; rename it.', { ...atParam, type: type.key });
      else if (types.has(p.key) || normKeys.has(p.key)) add('Parameter “{param}” of view “{view}” has the name of a type or rule; rename it.', atParam);
      paramKeys.add(p.key);
      if (p.type !== undefined && !(VIEW_PARAM_TYPES as readonly string[]).includes(p.type)) add('Parameter “{param}” of view “{view}” is a “{kind}”, which is not text, day or number.', { ...atParam, kind: p.type });
    }
    const scope = new Map<string, Binding>();
    for (const t of types.values()) scope.set(t.key, { k: 'collection', type: t });
    for (const key of normKeys) if (!types.has(key)) scope.set(key, { k: 'norm', key });
    for (const f of type.fields) scope.set(f.key, fieldBinding(f, types));
    for (const name of VIEW_NAMES) scope.set(name, VALUE);
    for (const p of params) if (isIdentifier(p.key)) scope.set(p.key, VALUE);
    // Checked as a rule on the type is; the messages are the rule's, said of the part.
    const check = (src: string, part: string, values: Record<string, string | number>) => {
      const said = (message: string, v: Record<string, string | number>) =>
        add(message.replace('The expression of rule “{rule}”', part).replace('Rule “{rule}”', part), { ...at, ...values, ...v });
      const parsed = parseExpression(src);
      if (!parsed.ok) {
        said('The expression of rule “{rule}” cannot be read at character {at}: {error}', { at: parsed.at + 1, error: parsed.error });
        return;
      }
      try {
        checkExpr(parsed.expr, scope, types, new Set<string>(), said);
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        said('The expression of rule “{rule}” is too long a chain to check; split it into rules.', {});
      }
    };
    const columns = Object.entries(view.columns);
    if (columns.length === 0) add('View “{view}” needs at least one column.', at);
    for (const [column, expr] of columns) {
      if (!isIdentifier(column)) add(`The name of column “{column}” of view “{view}” must use ${IDENT_RULE}.`, { ...at, column });
      if (!expr) add('Column “{column}” of view “{view}” has no expression.', { ...at, column });
      else check(expr, 'Column “{column}” of view “{view}”', { column });
    }
    if (view.where !== undefined) check(view.where, 'The condition of view “{view}”', {});
    if (view.order) {
      if (view.order.length === 0) add('The order of view “{view}” needs at least one column.', at);
      const keys = new Set<string>();
      for (const o of view.order) {
        if (!Object.hasOwn(view.columns, o.column)) add('View “{view}” is ordered by “{column}”, which is not a column of the view.', { ...at, column: o.column });
        else if (keys.has(o.column)) add('View “{view}” is ordered by “{column}” twice.', { ...at, column: o.column });
        keys.add(o.column);
        if (o.desc !== undefined && typeof o.desc !== 'boolean') add('The order of view “{view}” by “{column}” has a desc that is not true or false.', { ...at, column: o.column });
      }
    }
    const out = view.export;
    if (out) {
      if (out.columns.length === 0) add('The export of view “{view}” needs at least one column.', at);
      const names = new Set<string>();
      for (const c of out.columns) {
        if (!Object.hasOwn(view.columns, c.column)) add('The export of view “{view}” writes “{column}”, which is not a column of the view.', { ...at, column: c.column });
        const name = c.name ?? c.column;
        if (names.has(name)) add('The export of view “{view}” writes two columns named “{name}”.', { ...at, name });
        names.add(name);
      }
      if (out.places !== undefined && !(Number.isInteger(out.places) && out.places >= 0 && out.places <= 12)) {
        add('The export of view “{view}” writes {places} places; use a whole number from 0 to 12.', { ...at, places: out.places });
      }
      const total = out.total;
      if (total) {
        if (!total.label) add('The total of the export of view “{view}” needs a label.', at);
        if (!out.columns.some((c) => c.column === total.column)) add('The total of the export of view “{view}” puts its label in “{column}”, which the export does not write.', { ...at, column: total.column });
      }
      // The last rows (after the total) and the top rows (above the header):
      // `label` in one column, a CEL expression in each column of `values`.
      const exportRows = (list: ExportRow[], w: 'last' | 'top', rowScope: Map<string, Binding>, readsRecords: boolean) => {
        const W = w === 'last' ? 'Last' : 'Top';
        if (list.length === 0) add(`The ${w} rows of the export of view “{view}” need at least one row.`, at);
        list.forEach((row, i) => {
          const atRow = { ...at, row: i + 1, label: row.label };
          if (!row.label) add(`${W} row {row} of the export of view “{view}” needs a label.`, atRow);
          if (!out.columns.some((c) => c.column === row.column)) add(`${W} row “{label}” of the export of view “{view}” puts its label in “{column}”, which the export does not write.`, { ...atRow, column: row.column });
          const columns = Object.entries(row.values);
          if (columns.length === 0) add(`${W} row “{label}” of the export of view “{view}” needs a value in at least one column.`, atRow);
          for (const [column, src] of columns) {
            const part = `The value of “{column}” in ${w} row “{label}” of the export of view “{view}”`;
            const values = { ...atRow, column };
            if (!out.columns.some((c) => c.column === column)) add(`${W} row “{label}” of the export of view “{view}” gives a value to “{column}”, which the export does not write.`, values);
            else if (column === row.column) add(`${W} row “{label}” of the export of view “{view}” puts both its label and a value in “{column}”.`, values);
            if (!src) {
              add(`${part} has no expression.`, values);
              continue;
            }
            const said = (message: string, v: Record<string, string | number>) =>
              add(message.replace('The expression of rule “{rule}”', part).replace('Rule “{rule}”', part), { ...values, ...v });
            const parsed = parseExpression(src);
            if (!parsed.ok) {
              said('The expression of rule “{rule}” cannot be read at character {at}: {error}', { at: parsed.at + 1, error: parsed.error });
              continue;
            }
            if (!readsRecords) {
              for (const name of freeNames(parsed.expr).names) {
                if (types.has(name)) add(`${part} reads the records of {type}; it reads only the view's rows (rows), as_of and rules, so a closed period goes out as it was kept.`, { ...values, type: name });
              }
            }
            try {
              checkExpr(parsed.expr, rowScope, types, new Set<string>(), said);
            } catch (e) {
              if (!(e instanceof RangeError)) throw e;
              said('The expression of rule “{rule}” is too long a chain to check; split it into rules.', {});
            }
          }
        });
      };
      if (out.after) {
        // The rows of the view, `as_of`, the parameters and the rules; not the
        // records of a type, which would make a closed period's export change
        // with the ledger.
        const rowScope = new Map<string, Binding>();
        for (const key of normKeys) if (!types.has(key)) rowScope.set(key, { k: 'norm', key });
        for (const t of types.keys()) rowScope.set(t, VALUE);
        rowScope.set('rows', { k: 'rows', columns: new Set(Object.keys(view.columns)) });
        rowScope.set('as_of', VALUE);
        for (const p of params) if (isIdentifier(p.key)) rowScope.set(p.key, VALUE);
        for (const name of EXPORT_ROW_NAMES) {
          if (normKeys.has(name) || types.has(name)) add('The last rows of the export of view “{view}” read “{name}” for their own value, and a rule or type has that name; rename it.', { ...at, name });
        }
        exportRows(out.after, 'last', rowScope, false);
      }
      if (out.before) {
        // What the report is about: the parameters, `as_of`, the rules and
        // the records of the types (a closing does not keep such a view).
        const topScope = new Map<string, Binding>();
        for (const t of types.values()) topScope.set(t.key, { k: 'collection', type: t });
        for (const key of normKeys) if (!types.has(key)) topScope.set(key, { k: 'norm', key });
        topScope.set('as_of', VALUE);
        for (const p of params) if (isIdentifier(p.key)) topScope.set(p.key, VALUE);
        if (normKeys.has('as_of') || types.has('as_of')) add('The top rows of the export of view “{view}” read “{name}” for their own value, and a rule or type has that name; rename it.', { ...at, name: 'as_of' });
        exportRows(out.before, 'top', topScope, true);
      }
    }
  }

  const closingKeys = new Set<string>();
  for (const closing of def.closings) {
    const at = { closing: closing.key };
    if (!isIdentifier(closing.key)) add(`The name of closing “{closing}” must use ${IDENT_RULE}.`, at);
    if (closingKeys.has(closing.key)) add('Two closings are named “{closing}”.', at);
    closingKeys.add(closing.key);
    if (!closing.types.length) add('Closing “{closing}” needs the types whose records it freezes.', at);
    for (const type of closing.types) {
      if (!types.has(type)) add('Closing “{closing}” freezes “{type}”, which is not a type.', { ...at, type });
    }
    // An allocation's lines are part of the record they split, and change
    // only with it: a closing freezes them by freezing that record.
    for (const a of def.allocations) {
      if (closing.types.includes(a.to) && !closing.types.includes(a.from)) {
        add('Closing “{closing}” freezes {type}, the lines of allocation “{allocation}”; freeze {from} too, which they are part of.', { ...at, type: a.to, allocation: a.key, from: a.from });
      }
    }
    if (closing.role !== undefined && !(APPROVAL_ROLES as readonly string[]).includes(closing.role)) {
      add('Closing “{closing}” is for “{role}”, which is not owner or member.', { ...at, role: closing.role });
    }
    if (closing.role === undefined && !closing.workers?.length) add('Closing “{closing}” names nobody to close it: give it a role or Workers.', at);
    for (const worker of closing.workers ?? []) {
      if (!WORKER_ID.test(worker)) add('Closing “{closing}” names “{worker}”, which is not a Worker id.', { ...at, worker });
    }
    for (const need of closing.requires ?? []) {
      if (!(CLOSING_REQUIRES as readonly string[]).includes(need)) add('Closing “{closing}” requires “{need}”, which is not confirmed or no_exceptions.', { ...at, need });
    }
    for (const view of closing.views ?? []) {
      const kept = def.views.find((v) => v.key === view);
      if (!viewKeys.has(view) || !kept) {
        add('Closing “{closing}” keeps “{view}”, which is not a view.', { ...at, view });
        continue;
      }
      // A closing keeps one set of rows for the period's last day: not one
      // for each value a parameter could be given.
      if (kept.params?.length) add('Closing “{closing}” keeps “{view}”, which is read with parameters; a closing keeps a view read without them.', { ...at, view });
      // A kept export goes out as it was kept; top rows reading the records
      // would change with the ledger.
      // Directly, or through a rule whose expression reads them.
      const keptType = types.get(kept.type);
      const reads = (kept.export?.before ?? []).some((row) => Object.values(row.values).some((src) => {
        const parsed = parseExpression(src);
        if (!parsed.ok) return false;
        const names = [...freeNames(parsed.expr).names];
        return names.some((name) => types.has(name)) || (!!keptType && namesReadRecords(def, keptType, names, []));
      }));
      if (reads) add('Closing “{closing}” keeps “{view}”, whose top rows read the records of a type; a kept export reads only its rows, as_of and rules.', { ...at, view });
    }
  }

  // A line of an allocation is part of the record it splits, and its
  // history is that record's: a subject reads the record, not its lines.
  const splitTypes = new Map(def.allocations.map((a) => [a.to, a]));
  const subjectKeys = new Set<string>();
  for (const subject of def.subjects) {
    const at = { subject: subject.key };
    if (!isIdentifier(subject.key)) add(`The name of subject “{subject}” must use ${IDENT_RULE}.`, at);
    if (subjectKeys.has(subject.key)) add('Two subjects are named “{subject}”.', at);
    subjectKeys.add(subject.key);
    const type = types.get(subject.type);
    if (!type) {
      add('Subject “{subject}” is a “{type}”, which is not a type.', { ...at, type: subject.type });
      continue;
    }
    const line = splitTypes.get(type.key);
    if (line) add('Subject “{subject}” is a {type}, the lines of allocation “{allocation}”; make it the {from} they are part of.', { ...at, type: type.key, allocation: line.key, from: line.from });
    for (const f of subject.by ?? []) {
      if (!type.fields.some((x) => x.key === f)) add('Subject “{subject}” is named by “{field}”, which is not a field of {type}.', { ...at, field: f, type: type.key });
    }
    if (!subject.related.length) add('Subject “{subject}” needs the records tied to it (related).', at);
    const reached = new Set([type.key]);
    subject.related.forEach((link, i) => {
      const where = { ...at, link: i + 1 };
      const of = link.of ?? type.key;
      const mine = types.get(link.type);
      if (!mine) add('Link {link} of subject “{subject}” ties “{type}”, which is not a type.', { ...where, type: link.type });
      else {
        const split = splitTypes.get(mine.key);
        if (split) add('Link {link} of subject “{subject}” ties {type}, the lines of allocation “{allocation}”; tie the {from} they are part of.', { ...where, type: mine.key, allocation: split.key, from: split.from });
      }
      const theirs = reached.has(of) ? types.get(of) : undefined;
      if (!theirs) add('Link {link} of subject “{subject}” hangs off “{of}”, which is not the subject’s type or a type tied before it.', { ...where, of });
      const pairs = Object.entries(link.on);
      if (!pairs.length) add('Link {link} of subject “{subject}” needs the fields it is tied by (on).', where);
      for (const [field, other] of pairs) {
        const f = mine?.fields.find((x) => x.key === field);
        if (mine && !f) add('Link {link} of subject “{subject}” ties by “{field}”, which is not a field of {type}.', { ...where, field, type: mine.key });
        if (!theirs) continue;
        if (other === SUBJECT_ID) {
          if (f && !(f.type === 'ref' && f.ref === theirs.key)) {
            add('Link {link} of subject “{subject}” ties {type}.{field} to the id of {of}; only a reference to {of} holds its id.', { ...where, type: link.type, field, of: theirs.key });
          }
          continue;
        }
        const g = theirs.fields.find((x) => x.key === other);
        if (!g) add('Link {link} of subject “{subject}” ties to “{other}”, which is not a field of {of}.', { ...where, other, of: theirs.key });
        else if (f && f.type === 'ref') add('Link {link} of subject “{subject}” ties the reference {type}.{field} to {of}.{other}; tie a reference to “{id}”, the id of the record it points at.', { ...where, type: link.type, field, of: theirs.key, other, id: SUBJECT_ID });
        else if (f && f.type !== g.type) add('Link {link} of subject “{subject}” ties {type}.{field} ({kind}) to {of}.{other} ({otherKind}); tie fields of one kind.', { ...where, type: link.type, field, kind: f.type, of: theirs.key, other, otherKind: g.type });
      }
      if (mine) reached.add(mine.key);
    });
  }

  screenGaps(def, types, add);
  return gaps;
}

/** The check of the screens: each shows one type's records or one view's
 *  rows, by fields they have. */
function screenGaps(def: FunctionDefinition, types: Map<string, TypeDef>, add: (message: string, values: Record<string, string | number>) => void): void {
  const keys = new Set<string>();
  for (const screen of def.screens) {
    const at = { screen: screen.key };
    if (!isIdentifier(screen.key)) add(`The name of screen “{screen}” must use ${IDENT_RULE}.`, at);
    if (keys.has(screen.key)) add('Two screens are named “{screen}”.', at);
    keys.add(screen.key);
    const layout = screen.layout ?? 'table';
    if (!(SCREEN_LAYOUTS as readonly string[]).includes(layout)) {
      add('Screen “{screen}” is laid out as “{layout}”, which is not one of {layouts}.', { ...at, layout, layouts: SCREEN_LAYOUTS.join(', ') });
    }
    if ((screen.type === undefined) === (screen.view === undefined)) {
      add('Screen “{screen}” shows the records of one type or the rows of one view; give it one of them.', at);
      continue;
    }
    if (screen.view !== undefined) {
      const view = def.views.find((v) => v.key === screen.view);
      if (!view) { add('Screen “{screen}” shows view “{view}”, which is not defined.', { ...at, view: screen.view }); continue; }
      for (const c of [...(screen.columns ?? []), ...(screen.totals ?? [])]) {
        if (!(c in view.columns)) add('Screen “{screen}” shows “{column}”, which is not a column of view {view}.', { ...at, column: c, view: view.key });
      }
      // A view already lists, orders and counts as it says itself.
      if (layout !== 'table') add('Screen “{screen}” shows a view, which is laid out as a table.', at);
      if (screen.filter?.length || screen.metrics?.length || screen.order?.length || screen.group !== undefined || screen.date !== undefined) {
        add('Screen “{screen}” shows a view; write its conditions and order in the view.', at);
      }
      continue;
    }
    const type = types.get(screen.type!);
    if (!type) { add('Screen “{screen}” shows “{type}”, which is not a type.', { ...at, type: screen.type! }); continue; }
    const field = (key: string) => type.fields.find((f) => f.key === key);
    const missing = (key: string) => add('Screen “{screen}” uses “{field}”, which is not a field of {type}.', { ...at, field: key, type: type.key });
    for (const c of screen.columns ?? []) if (!field(c)) missing(c);
    for (const c of screen.totals ?? []) {
      const of = field(c);
      if (!of) missing(c);
      else if (!['money', 'quantity', 'number'].includes(of.type)) add('Screen “{screen}” adds up “{field}”, which is not an amount or a number.', { ...at, field: c });
    }
    for (const o of screen.order ?? []) if (!field(o.column)) missing(o.column);
    if (layout === 'board') {
      const g = screen.group === undefined ? undefined : field(screen.group);
      if (!g || !['choice', 'ref', 'boolean'].includes(g.type)) add('Screen “{screen}” is a board and needs a choice, reference or yes/no field to make its columns (group).', at);
    } else if (screen.group !== undefined) {
      const g = field(screen.group);
      if (!g) missing(screen.group);
    }
    if (layout === 'calendar') {
      const d = screen.date === undefined ? undefined : field(screen.date);
      if (!d || !['date', 'datetime'].includes(d.type)) add('Screen “{screen}” is a calendar and needs a date field (date).', at);
    } else if (screen.date !== undefined && !field(screen.date)) missing(screen.date);
    const filters = [...(screen.filter ?? []), ...(screen.metrics ?? []).flatMap((m) => m.filter ?? [])];
    for (const f of filters) {
      const of = field(f.field);
      if (!of) { missing(f.field); continue; }
      if (!f.is.length) add('Screen “{screen}” lists by “{field}” and needs the values it may hold (is).', { ...at, field: f.field });
      if (of.type === 'choice') {
        for (const v of f.is) if (!(of.options ?? []).includes(v)) add('Screen “{screen}” lists by “{value}”, which is not a choice of “{field}”.', { ...at, value: v, field: f.field });
      }
    }
    for (const m of screen.metrics ?? []) {
      if (m.sum === undefined) continue;
      const of = field(m.sum);
      if (!of) missing(m.sum);
      else if (!['money', 'quantity', 'number'].includes(of.type)) add('Screen “{screen}” adds up “{field}”, which is not an amount or a number.', { ...at, field: m.sum });
    }
  }
}

/** Two quantity fields can hold amounts in the same unit; whether two
 *  values do is the ledger's to see, record by record (sameUnit). */
function sharesUnit(a: FieldDef, b: FieldDef): boolean {
  const unitsOf = (f: FieldDef) => (f.unit ? [f.unit] : f.units ?? []);
  return unitsOf(a).some((u) => unitsOf(b).includes(u));
}

function fieldBinding(f: FieldDef, types: Map<string, TypeDef>): Binding {
  const target = f.type === 'ref' && f.ref ? types.get(f.ref) : undefined;
  return target ? { k: 'record', type: target, field: true } : { k: 'value', field: true };
}

/** Walks an expression, reporting names it cannot resolve. Collects the
 *  rules it uses into `used`. */
function checkExpr(
  expr: Expr, scope: Map<string, Binding>, types: Map<string, TypeDef>, used: Set<string>,
  report: (message: string, values: Record<string, string | number>) => void,
): Binding {
  const walk = (e: Expr, s: Map<string, Binding> = scope): Binding => checkExpr(e, s, types, used, report);
  switch (expr.k) {
    case 'lit':
      return VALUE;
    case 'ident': {
      const b = scope.get(expr.name);
      if (!b) {
        report('Rule “{rule}” uses “{name}”, which is not a type, a field or a rule.', { name: expr.name });
        return VALUE;
      }
      if (b.k === 'norm') used.add(b.key);
      return b;
    }
    case 'select': {
      const owner = walk(expr.operand);
      if (owner.k === 'row') {
        if (!owner.columns.has(expr.field)) report('Rule “{rule}” uses “{field}”, which is not a column of the view.', { field: expr.field });
        return VALUE;
      }
      if (owner.k !== 'collection' && owner.k !== 'record') return VALUE;
      const f = owner.type.fields.find((x) => x.key === expr.field);
      if (!f) {
        report('Rule “{rule}” uses “{type}.{field}”, which is not a field of {type}.', { type: owner.type.key, field: expr.field });
        return VALUE;
      }
      return fieldBinding(f, types);
    }
    case 'call': {
      if (expr.target && MACROS.has(expr.fn)) {
        const list = walk(expr.target);
        const [item, ...rest] = expr.args;
        if (!item || item.k !== 'ident' || rest.length === 0) {
          report('Rule “{rule}” calls “{fn}” without a name for each item and a condition.', { fn: expr.fn });
          return VALUE;
        }
        const inner = new Map(scope);
        inner.set(item.name, list.k === 'collection' ? { k: 'record', type: list.type } : list.k === 'rows' ? { k: 'row', columns: list.columns } : VALUE);
        for (const a of rest) walk(a, inner);
        return expr.fn === 'filter' && (list.k === 'collection' || list.k === 'rows') ? list : VALUE;
      }
      if (expr.fn === 'has' && !expr.target) {
        // A field of another record (`has(x.field)`), or of the record itself by name (`has(field)`).
        const a = expr.args.length === 1 ? expr.args[0] : undefined;
        const named = a?.k === 'ident' ? scope.get(a.name) : undefined;
        if (a?.k === 'select') {
          walk(a);
        } else if (named && 'field' in named && named.field) {
          // The name is the record's own field; whether it holds a value is the ledger's to see.
        } else if (a?.k === 'ident') {
          report('Rule “{rule}” asks “has” of “{name}”, which is not a field of the record; write has(field) or has(x.field).', { name: a.name });
        } else {
          report('Rule “{rule}” calls “has” with something other than one field; write has(field) or has(x.field).', {});
        }
        return VALUE;
      }
      if (!(expr.target ? EXPRESSION_METHODS : EXPRESSION_FUNCTIONS).has(expr.fn)) {
        report('Rule “{rule}” calls “{fn}”, which is not a function rules can use.', { fn: expr.fn });
      }
      const takes = expr.target ? EXPRESSION_METHODS.get(expr.fn) : ARITY.get(expr.fn);
      if (takes !== undefined && expr.args.length !== takes) {
        report('Rule “{rule}” calls “{fn}” with {count} values; it takes {takes}.', { fn: expr.fn, count: expr.args.length, takes });
      }
      // A plain number has no unit, so whether it is minutes or hours is a guess.
      let length = expr.fn === 'addMinutes' && !expr.target ? expr.args[1] : undefined;
      if (length?.k === 'unary' && length.op === '-') length = length.operand;
      if (length?.k === 'lit' && typeof length.value === 'number') {
        report('Rule “{rule}” gives “{fn}” a plain number where it takes a length of time in min or h.', { fn: expr.fn });
      }
      if (expr.target) walk(expr.target);
      const given = expr.args.map((a) => walk(a));
      if (expr.fn === 'confirmed' && !expr.target) {
        // What it gives is still the records of the type, so the fields read
        // from them are checked too.
        if (given[0]?.k === 'collection') return given[0];
        if (given[0]?.k === 'record') report('Rule “{rule}” gives “{fn}” one record; it takes the records of a type.', { fn: expr.fn });
      }
      return VALUE;
    }
    case 'index': {
      // One item of a type's records is a record of that type, so the
      // fields read from it are checked too.
      const list = walk(expr.operand);
      walk(expr.index);
      return list.k === 'collection' ? { k: 'record', type: list.type } : list.k === 'rows' ? { k: 'row', columns: list.columns } : VALUE;
    }
    case 'list':
      for (const item of expr.items) walk(item);
      return VALUE;
    case 'map':
      for (const { key, value } of expr.entries) { walk(key); walk(value); }
      return VALUE;
    case 'unary':
      walk(expr.operand);
      return VALUE;
    case 'binary':
      walk(expr.left);
      walk(expr.right);
      return VALUE;
    case 'cond':
      walk(expr.test);
      walk(expr.then);
      walk(expr.otherwise);
      return VALUE;
  }
}

/** One circle of rules that use each other, if there is one. */
function findCircle(edges: Map<string, Set<string>>): string[] | null {
  const state = new Map<string, 'open' | 'done'>();
  const path: string[] = [];
  const visit = (node: string): string[] | null => {
    if (state.get(node) === 'done') return null;
    if (state.get(node) === 'open') return [...path.slice(path.indexOf(node)), node];
    state.set(node, 'open');
    path.push(node);
    for (const next of edges.get(node) ?? []) {
      const found = visit(next);
      if (found) return found;
    }
    path.pop();
    state.set(node, 'done');
    return null;
  };
  for (const node of edges.keys()) {
    const found = visit(node);
    if (found) return found;
  }
  return null;
}

/** What still has to be done before a function can be published: an
 *  intent, something it keeps, something that happens to it, and a typed
 *  part the kernel can read. */
export function publishGaps(def: FunctionDefinition): DefinitionGap[] {
  const gaps: DefinitionGap[] = [];
  if (!def.intent.trim()) gaps.push({ message: 'Write what this function is for.' });
  const events = def.types.filter((t) => t.kind === 'commitment' || t.kind === 'fact').length;
  if (def.sections.things.length + def.types.length - events === 0) gaps.push({ message: 'Add at least one thing it keeps track of.' });
  const happens = def.sections.commitments.length + def.sections.facts.length + events;
  if (happens === 0) gaps.push({ message: 'Add at least one commitment or fact.' });
  if (def.types.length === 0) gaps.push({ message: 'Add at least one type of record with its fields. Without one the function has no screens.' });
  return [...gaps, ...definitionErrors(def)];
}

/** A gap as one English sentence, its placeholders filled. */
export function gapText(gap: DefinitionGap): string {
  return gap.message.replace(/\{(\w+)\}/g, (all, name: string) => (gap.values && name in gap.values ? String(gap.values[name]) : all));
}

/** The order_index that puts a new row after the last one. */
export function nextOrder(rows: readonly { order_index: number | null }[]): number {
  let last = 0;
  for (const r of rows) if (r.order_index != null && r.order_index > last) last = r.order_index;
  return last + 1;
}

/** A status change as the row stores it: publishing stamps the time, going
 *  back to a draft clears it. */
export function statusPatch(status: FunctionStatus, now = new Date()): { status: FunctionStatus; published_at: string | null } {
  return { status, published_at: status === 'published' ? now.toISOString() : null };
}

/** A calendar day (`yyyy-MM-dd`) as a whole number of days, or null when
 *  it is not one. Read as UTC, so no time zone can move it. */
function dayOf(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time / 86_400_000 : null;
}

// --- expressions ----------------------------------------------------------
//
// Reads a rule's expression (PRODUCT.md §9.4: expressions are CEL). This is
// the parser: it turns the text into a tree, or says where it stops making
// sense, so a definition can be checked when it is saved. The tree is
// evaluated against a record further down (`evaluateNorms`).
//
// The grammar is CEL's (cel-spec, langdef.md) without bytes, raw and
// triple-quoted strings, which a rule does not need. An expression is kept
// to a size a machine can check (principle 8): a length and a nesting limit.

export type Expr =
  | { k: 'lit'; value: string | number | boolean | null; at: number }
  | { k: 'ident'; name: string; at: number }
  | { k: 'select'; operand: Expr; field: string; at: number }
  | { k: 'call'; target: Expr | null; fn: string; args: Expr[]; at: number }
  | { k: 'index'; operand: Expr; index: Expr; at: number }
  | { k: 'list'; items: Expr[]; at: number }
  | { k: 'map'; entries: { key: Expr; value: Expr }[]; at: number }
  | { k: 'unary'; op: '!' | '-'; operand: Expr; at: number }
  | { k: 'binary'; op: string; left: Expr; right: Expr; at: number }
  | { k: 'cond'; test: Expr; then: Expr; otherwise: Expr; at: number };

export type ParseResult = { ok: true; expr: Expr } | { ok: false; error: string; at: number };

const MAX_EXPRESSION_LENGTH = 2000;
const MAX_EXPRESSION_DEPTH = 32;

/** Words CEL keeps for itself: never a name. */
const RESERVED_WORDS = new Set([
  'true', 'false', 'null', 'in', 'as', 'break', 'const', 'continue', 'else', 'for', 'function', 'if',
  'import', 'let', 'loop', 'package', 'namespace', 'return', 'var', 'void', 'while',
]);

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A name an expression can use: a CEL identifier that is not reserved. */
function isIdentifier(name: string): boolean {
  return IDENT.test(name) && !RESERVED_WORDS.has(name);
}

type Token =
  | { t: 'num'; value: number; at: number }
  | { t: 'str'; value: string; at: number }
  | { t: 'ident'; value: string; at: number }
  | { t: 'op'; value: string; at: number }
  | { t: 'end'; at: number };

class Stop extends Error {
  constructor(message: string, readonly at: number) { super(message); }
}

const OPERATORS = ['&&', '||', '==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '%', '!', '?', ':', '.', ',', '(', ')', '[', ']', '{', '}'];
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", '"': '"', '`': '`', '?': '?', a: '\x07', b: '\b', f: '\f', v: '\v' };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    const at = i;
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const hex = /^0[xX][0-9a-fA-F]+[uU]?/.exec(src.slice(i));
      if (hex) { out.push({ t: 'num', value: parseInt(hex[0].replace(/[uU]$/, ''), 16), at }); i += hex[0].length; continue; }
      const m = /^(?:[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|\.[0-9]+(?:[eE][+-]?[0-9]+)?)[uU]?/.exec(src.slice(i))!;
      out.push({ t: 'num', value: Number(m[0].replace(/[uU]$/, '')), at });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let value = '';
      i++;
      for (;;) {
        if (i >= src.length || src[i] === '\n') throw new Stop('A text value is not closed.', at);
        const ch = src[i];
        if (ch === c) { i++; break; }
        if (ch === '\\') {
          const next = src[i + 1];
          if (next === 'u' || next === 'x') {
            const len = next === 'u' ? 4 : 2;
            const code = src.slice(i + 2, i + 2 + len);
            if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(code)) throw new Stop('An escape in a text value is not valid.', i);
            value += String.fromCharCode(parseInt(code, 16));
            i += 2 + len;
            continue;
          }
          if (next === undefined || !(next in ESCAPES)) throw new Stop('An escape in a text value is not valid.', i);
          value += ESCAPES[next];
          i += 2;
          continue;
        }
        value += ch;
        i++;
      }
      out.push({ t: 'str', value, at });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: 'ident', value: m[0], at });
      i += m[0].length;
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (!op) throw new Stop(`“${c}” cannot be used here.`, at);
    out.push({ t: 'op', value: op, at });
    i += op.length;
  }
  out.push({ t: 'end', at: src.length });
  return out;
}

class Parser {
  private i = 0;
  private depth = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token { return this.tokens[this.i]; }
  private isOp(value: string): boolean { const t = this.peek(); return t.t === 'op' && t.value === value; }
  private isWord(value: string): boolean { const t = this.peek(); return t.t === 'ident' && t.value === value; }
  private take(): Token { return this.tokens[this.i++]; }
  private expect(value: string): void {
    if (!this.isOp(value)) throw new Stop(`“${value}” is missing.`, this.peek().at);
    this.i++;
  }

  parse(): Expr {
    const expr = this.expr();
    const rest = this.peek();
    if (rest.t !== 'end') throw new Stop('The expression continues after it should have ended.', rest.at);
    return expr;
  }

  private expr(): Expr {
    if (++this.depth > MAX_EXPRESSION_DEPTH) throw new Stop(`The expression nests more than ${MAX_EXPRESSION_DEPTH} levels.`, this.peek().at);
    try {
      const test = this.or();
      if (!this.isOp('?')) return test;
      this.i++;
      const then = this.or();
      this.expect(':');
      return { k: 'cond', test, then, otherwise: this.expr(), at: test.at };
    } finally {
      this.depth--;
    }
  }

  private binaryLevel(next: () => Expr, ops: readonly string[], words: readonly string[] = []): Expr {
    let left = next();
    for (;;) {
      const t = this.peek();
      const op = t.t === 'op' && ops.includes(t.value) ? t.value : t.t === 'ident' && words.includes(t.value) ? t.value : null;
      if (!op) return left;
      this.i++;
      left = { k: 'binary', op, left, right: next(), at: t.at };
    }
  }

  private or = (): Expr => this.binaryLevel(this.and, ['||']);
  private and = (): Expr => this.binaryLevel(this.relation, ['&&']);
  private relation = (): Expr => this.binaryLevel(this.addition, ['<', '<=', '>', '>=', '==', '!='], ['in']);
  private addition = (): Expr => this.binaryLevel(this.multiplication, ['+', '-']);
  private multiplication = (): Expr => this.binaryLevel(this.unary, ['*', '/', '%']);

  private unary = (): Expr => {
    const t = this.peek();
    if (t.t === 'op' && (t.value === '!' || t.value === '-')) {
      // Each `!` or `-` is a level too, so a long run of them stays within
      // the nesting limit the check can walk.
      if (++this.depth > MAX_EXPRESSION_DEPTH) throw new Stop(`The expression nests more than ${MAX_EXPRESSION_DEPTH} levels.`, t.at);
      this.i++;
      try {
        return { k: 'unary', op: t.value, operand: this.unary(), at: t.at };
      } finally {
        this.depth--;
      }
    }
    return this.member();
  };

  private member(): Expr {
    let expr = this.primary();
    for (;;) {
      if (this.isOp('.')) {
        this.i++;
        const name = this.take();
        if (name.t !== 'ident') throw new Stop('A name is missing after “.”.', name.at);
        if (RESERVED_WORDS.has(name.value)) throw new Stop(`“${name.value}” is a reserved word.`, name.at);
        if (this.isOp('(')) expr = { k: 'call', target: expr, fn: name.value, args: this.args(')'), at: name.at };
        else expr = { k: 'select', operand: expr, field: name.value, at: name.at };
      } else if (this.isOp('[')) {
        const at = this.take().at;
        const index = this.expr();
        this.expect(']');
        expr = { k: 'index', operand: expr, index, at };
      } else {
        return expr;
      }
    }
  }

  /** A comma-separated list after an opening bracket, a trailing comma allowed. */
  private args(close: string): Expr[] {
    this.i++;
    const items: Expr[] = [];
    while (!this.isOp(close)) {
      items.push(this.expr());
      if (!this.isOp(',')) break;
      this.i++;
    }
    this.expect(close);
    return items;
  }

  private primary(): Expr {
    const t = this.peek();
    if (t.t === 'num') { this.i++; return { k: 'lit', value: t.value, at: t.at }; }
    if (t.t === 'str') { this.i++; return { k: 'lit', value: t.value, at: t.at }; }
    if (t.t === 'ident') {
      this.i++;
      if (t.value === 'true' || t.value === 'false') return { k: 'lit', value: t.value === 'true', at: t.at };
      if (t.value === 'null') return { k: 'lit', value: null, at: t.at };
      if (RESERVED_WORDS.has(t.value)) throw new Stop(`“${t.value}” is a reserved word.`, t.at);
      if (this.isOp('(')) return { k: 'call', target: null, fn: t.value, args: this.args(')'), at: t.at };
      return { k: 'ident', name: t.value, at: t.at };
    }
    if (t.t === 'op' && t.value === '(') {
      this.i++;
      const inner = this.expr();
      this.expect(')');
      return inner;
    }
    if (t.t === 'op' && t.value === '[') return { k: 'list', items: this.args(']'), at: t.at };
    if (t.t === 'op' && t.value === '{') {
      this.i++;
      const entries: { key: Expr; value: Expr }[] = [];
      while (!this.isOp('}')) {
        const key = this.expr();
        this.expect(':');
        entries.push({ key, value: this.expr() });
        if (!this.isOp(',')) break;
        this.i++;
      }
      this.expect('}');
      return { k: 'map', entries, at: t.at };
    }
    if (t.t === 'end') throw new Stop('The expression ends too early.', t.at);
    if (this.isWord('in')) throw new Stop('“in” needs a value on its left.', t.at);
    throw new Stop(`“${t.t === 'op' ? t.value : ''}” cannot start a value.`, t.at);
  }
}

/** Parses one expression. A failure says why and at which character. */
export function parseExpression(src: string): ParseResult {
  if (!src.trim()) return { ok: false, error: 'The expression is empty.', at: 0 };
  if (src.length > MAX_EXPRESSION_LENGTH) return { ok: false, error: `The expression is longer than ${MAX_EXPRESSION_LENGTH} characters.`, at: MAX_EXPRESSION_LENGTH };
  try {
    return { ok: true, expr: new Parser(tokenize(src)).parse() };
  } catch (e) {
    if (e instanceof Stop) return { ok: false, error: e.message, at: e.at };
    throw e;
  }
}

/** Every name an expression reads (fields, rules, types, macro items). */
function identNames(expr: Expr, out = new Set<string>()): Set<string> {
  switch (expr.k) {
    case 'ident': out.add(expr.name); break;
    case 'select': identNames(expr.operand, out); break;
    case 'call': if (expr.target) identNames(expr.target, out); for (const a of expr.args) identNames(a, out); break;
    case 'index': identNames(expr.operand, out); identNames(expr.index, out); break;
    case 'list': for (const i of expr.items) identNames(i, out); break;
    case 'map': for (const { key, value } of expr.entries) { identNames(key, out); identNames(value, out); } break;
    case 'unary': identNames(expr.operand, out); break;
    case 'binary': identNames(expr.left, out); identNames(expr.right, out); break;
    case 'cond': identNames(expr.test, out); identNames(expr.then, out); identNames(expr.otherwise, out); break;
    default: break;
  }
  return out;
}

/** The names an expression reads that no macro gives to its items, the
 *  fields it selects anywhere (`x.field`, `x["field"]`), and whether it
 *  indexes by something other than a written key (`x[k]`), which may read
 *  any field. */
function freeNames(expr: Expr, bound: ReadonlySet<string> = new Set(), out = { names: new Set<string>(), fields: new Set<string>(), anyField: false }) {
  const walk = (e: Expr, b: ReadonlySet<string> = bound) => freeNames(e, b, out);
  switch (expr.k) {
    case 'ident': if (!bound.has(expr.name)) out.names.add(expr.name); break;
    case 'select': out.fields.add(expr.field); walk(expr.operand); break;
    case 'call': {
      if (expr.target) walk(expr.target);
      const [item, ...rest] = expr.args;
      if (expr.target && MACROS.has(expr.fn) && item?.k === 'ident') {
        const inner = new Set(bound).add(item.name);
        for (const a of rest) walk(a, inner);
      } else {
        for (const a of expr.args) walk(a);
      }
      break;
    }
    case 'index':
      if (expr.index.k === 'lit' && typeof expr.index.value === 'string') out.fields.add(expr.index.value);
      else if (!(expr.index.k === 'lit' && typeof expr.index.value === 'number')) out.anyField = true;
      walk(expr.operand); walk(expr.index); break;
    case 'list': for (const i of expr.items) walk(i); break;
    case 'map': for (const { key, value } of expr.entries) { walk(key); walk(value); } break;
    case 'unary': walk(expr.operand); break;
    case 'binary': walk(expr.left); walk(expr.right); break;
    case 'cond': walk(expr.test); walk(expr.then); walk(expr.otherwise); break;
    default: break;
  }
  return out;
}

/** Pure. The columns of view `key` that the last rows of its export
 *  (ViewExport.after) may read: every column named as a field in their
 *  expressions, or every column when one indexes by a key worked out. A
 *  row that could not work one of them out is not written, as a column the
 *  export writes is not. Empty without last rows. */
export function exportRowColumns(def: FunctionDefinition, key: string): Set<string> {
  const view = def.views.find((v) => v.key === key);
  const read = new Set<string>();
  if (!view) return read;
  for (const row of view.export?.after ?? []) {
    for (const src of Object.values(row.values)) {
      const parsed = parseExpression(src);
      if (!parsed.ok) continue;
      const names = freeNames(parsed.expr);
      if (names.anyField) return new Set(Object.keys(view.columns));
      for (const f of names.fields) if (Object.hasOwn(view.columns, f)) read.add(f);
    }
  }
  return read;
}

// --- evaluation -----------------------------------------------------------
//
// Applies a definition's rules to one record (PRODUCT.md §9.4: rules and
// calculations). A rule on the record's type either fills a field from its
// expression (`derive`) or checks that the record keeps it; the version used
// is the one in effect on the record's day. Amounts are decimals held
// exactly (digits and a scale), so `net * 0.1021` is the exact product and
// rounding happens only where the expression says (floor, ceil, round).
// Amounts in different currencies or units are never added or compared.
// What the evaluation cannot work out (a field the record leaves empty, a
// record a reference points at that cannot be read) leaves the rule
// unevaluated with the reason, never kept or broken.

/** A decimal: n × 10^-s. */
interface Dec { n: bigint; s: number }

/** A value inside an evaluation. */
type Val =
  | null | boolean | string
  | { t: 'num'; d: Dec }
  | { t: 'money'; d: Dec; currency: string }
  | { t: 'qty'; d: Dec; unit: string }
  | { t: 'list'; items: Val[] }
  | { t: 'map'; entries: Map<string, Val> }
  | { t: 'record'; type: TypeDef; fields: Record<string, unknown>; id?: string; stage?: string }
  | { t: 'collection'; type: TypeDef };

/** Something the evaluation cannot work out, in English. */
class Unevaluated extends Error {}

const BIG = { zero: BigInt(0), one: BigInt(1), two: BigInt(2), ten: BigInt(10) };
/** Places a division keeps. */
const DIVISION_PLACES = 20;
/** Digits a value may grow to before the evaluation gives up on it. */
const MAX_DIGITS = 80;
/** How deep rules may call rules and records may point at records. */
const MAX_EVAL_DEPTH = 16;

const pow10 = (k: number): bigint => BIG.ten ** BigInt(k);

function decOf(text: string): Dec | null {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text.trim());
  if (!m) return null;
  const frac = m[3] ?? '';
  const shift = frac.length - Number(m[4] ?? 0);
  if (Math.abs(shift) > MAX_DIGITS) return null;
  const n = BigInt(m[2] + frac);
  const d = shift < 0 ? { n: n * pow10(-shift), s: 0 } : { n, s: shift };
  try {
    return tidy({ n: m[1] ? -d.n : d.n, s: d.s });
  } catch {
    return null;
  }
}

/** Trailing zeros dropped, so equal values have one form. */
function tidy(d: Dec): Dec {
  let { n, s } = d;
  while (s > 0 && n % BIG.ten === BIG.zero) { n /= BIG.ten; s--; }
  if ((n < BIG.zero ? -n : n).toString().length > MAX_DIGITS) throw new Unevaluated(`A value grew past ${MAX_DIGITS} digits.`);
  return { n, s };
}

function decText(d: Dec): string {
  const neg = d.n < BIG.zero;
  const digits = (neg ? -d.n : d.n).toString().padStart(d.s + 1, '0');
  const whole = d.s ? `${digits.slice(0, -d.s)}.${digits.slice(-d.s)}` : digits;
  return neg ? `-${whole}` : whole;
}

const scaled = (d: Dec, s: number): bigint => d.n * pow10(s - d.s);
const decAdd = (a: Dec, b: Dec): Dec => { const s = Math.max(a.s, b.s); return tidy({ n: scaled(a, s) + scaled(b, s), s }); };
const decNeg = (a: Dec): Dec => ({ n: -a.n, s: a.s });
const decMul = (a: Dec, b: Dec): Dec => tidy({ n: a.n * b.n, s: a.s + b.s });
function decDiv(a: Dec, b: Dec): Dec {
  if (b.n === BIG.zero) throw new Unevaluated('The expression divides by zero.');
  // a / b to DIVISION_PLACES, cut toward zero.
  return tidy({ n: (a.n * pow10(DIVISION_PLACES + b.s)) / (b.n * pow10(a.s)), s: DIVISION_PLACES });
}
function decCmp(a: Dec, b: Dec): number {
  const s = Math.max(a.s, b.s);
  const x = scaled(a, s), y = scaled(b, s);
  return x < y ? -1 : x > y ? 1 : 0;
}
/** To `places` decimal places (negative: tens, hundreds…). */
function decRound(a: Dec, places: number, how: 'floor' | 'ceil' | 'round' | 'trunc'): Dec {
  if (places >= a.s) return a;
  const factor = pow10(a.s - places);
  let q = a.n / factor;
  const r = a.n - q * factor;
  if (r !== BIG.zero) {
    if (how === 'floor' && a.n < BIG.zero) q -= BIG.one;
    if (how === 'ceil' && a.n > BIG.zero) q += BIG.one;
    // Half away from zero.
    if (how === 'round' && (r < BIG.zero ? -r : r) * BIG.two >= factor) q += a.n < BIG.zero ? -BIG.one : BIG.one;
  }
  return places >= 0 ? tidy({ n: q, s: places }) : tidy({ n: q * pow10(-places), s: 0 });
}

type Numeric = Extract<Val, { d: Dec }>;
const isNumeric = (v: Val): v is Numeric => typeof v === 'object' && v !== null && 'd' in v;
const num = (d: Dec): Val => ({ t: 'num', d });
const whole = (n: number): Val => num({ n: BigInt(n), s: 0 });
const isKind = <K extends string>(v: Val, t: K): v is Extract<Val, { t: K }> => typeof v === 'object' && v !== null && v.t === t;

function describe(v: Val): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return 'a true/false value';
  if (typeof v === 'string') return 'text';
  switch (v.t) {
    case 'num': return 'a number';
    case 'money': return `an amount in ${v.currency}`;
    case 'qty': return `a quantity in ${v.unit}`;
    case 'list': return 'a list';
    case 'map': return 'a map';
    case 'record': return `a record of ${v.type.key}`;
    case 'collection': return `the records of ${v.type.key}`;
  }
}

/** The same kind of number with another amount. */
function like(v: Numeric, d: Dec): Numeric {
  return v.t === 'money' ? { t: 'money', d, currency: v.currency } : v.t === 'qty' ? { t: 'qty', d, unit: v.unit } : { t: 'num', d };
}

/** The units that are lengths of time, as minutes each. Only these convert:
 *  a company's own units (a working day, a shift) are not a set length. */
const TIME_UNITS = new Map([['min', 1], ['h', 60]]);

/** A quantity of time in minutes; null for anything else. */
function inMinutes(v: Val): Dec | null {
  if (!isKind(v, 'qty')) return null;
  const per = TIME_UNITS.get(v.unit);
  return per === undefined ? null : decMul(v.d, { n: BigInt(per), s: 0 });
}

/** Two numbers made comparable: a plain number takes the other's currency
 *  or unit (`max(net - threshold, 0)`); two amounts must share theirs, except
 *  lengths of time in min and h, which both become minutes. */
function pair(a: Val, b: Val, op: string): [Numeric, Numeric] {
  if (!isNumeric(a) || !isNumeric(b)) throw new Unevaluated(`“${op}” cannot take ${describe(a)} and ${describe(b)}.`);
  if (a.t === 'num' && b.t !== 'num') return [like(b, a.d), b];
  if (b.t === 'num' && a.t !== 'num') return [a, like(a, b.d)];
  if (a.t === 'qty' && b.t === 'qty' && a.unit !== b.unit) {
    const x = inMinutes(a), y = inMinutes(b);
    if (x && y) return [{ t: 'qty', d: x, unit: 'min' }, { t: 'qty', d: y, unit: 'min' }];
  }
  if (a.t === 'money' && b.t === 'money' && a.currency !== b.currency) throw new Unevaluated(`“${op}” cannot take amounts in ${a.currency} and ${b.currency}.`);
  if (a.t === 'qty' && b.t === 'qty' && a.unit !== b.unit) throw new Unevaluated(`“${op}” cannot take quantities in ${a.unit} and ${b.unit}.`);
  if (a.t !== b.t) throw new Unevaluated(`“${op}” cannot take ${describe(a)} and ${describe(b)}.`);
  return [a, b];
}

function arithmetic(op: string, a: Val, b: Val): Val {
  if (op === '+' && typeof a === 'string' && typeof b === 'string') return a + b;
  if (op === '+' && isKind(a, 'list') && isKind(b, 'list')) return { t: 'list', items: [...a.items, ...b.items] };
  if (!isNumeric(a) || !isNumeric(b)) throw new Unevaluated(`“${op}” cannot take ${describe(a)} and ${describe(b)}.`);
  switch (op) {
    case '+':
    case '-': {
      // Adding a plain number to an amount would give it a currency it never
      // had, except zero, which is what the sum of no amounts is.
      const zero = (v: Numeric) => v.t === 'num' && v.d.n === BIG.zero;
      if ((a.t === 'num') !== (b.t === 'num') && !zero(a) && !zero(b)) throw new Unevaluated(`“${op}” cannot take ${describe(a)} and ${describe(b)}.`);
      const [x, y] = pair(a, b, op);
      return like(x, decAdd(x.d, op === '+' ? y.d : decNeg(y.d)));
    }
    case '*':
      if (a.t !== 'num' && b.t !== 'num') throw new Unevaluated(`“*” cannot multiply ${describe(a)} by ${describe(b)}.`);
      return like(a.t === 'num' ? b : a, decMul(a.d, b.d));
    case '/': {
      if (b.t === 'num') return like(a, decDiv(a.d, b.d));
      if (a.t === 'num') throw new Unevaluated(`“/” cannot divide a number by ${describe(b)}.`);
      const [x, y] = pair(a, b, op);
      return num(decDiv(x.d, y.d));
    }
    case '%': {
      if (a.t !== 'num' || b.t !== 'num') throw new Unevaluated(`“%” takes numbers, not ${describe(a)} and ${describe(b)}.`);
      // CEL's: the remainder has the sign of the left side.
      const q = decRound(decDiv(a.d, b.d), 0, 'trunc');
      return num(decAdd(a.d, decNeg(decMul(q, b.d))));
    }
  }
  throw new Unevaluated(`“${op}” is not an operator.`);
}

function equal(a: Val, b: Val): boolean {
  if (isNumeric(a) && isNumeric(b)) { const [x, y] = pair(a, b, '=='); return decCmp(x.d, y.d) === 0; }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  if (a.t === 'list' && b.t === 'list') return a.items.length === b.items.length && a.items.every((x, i) => equal(x, b.items[i]));
  if (a.t === 'map' && b.t === 'map') return a.entries.size === b.entries.size && [...a.entries].every(([k, x]) => b.entries.has(k) && equal(x, b.entries.get(k)!));
  if (a.t === 'record' && b.t === 'record') return a.id !== undefined && a.id === b.id;
  return false;
}

function compare(op: string, a: Val, b: Val): boolean {
  let c: number;
  if (typeof a === 'string' && typeof b === 'string') c = a < b ? -1 : a > b ? 1 : 0;
  else { const [x, y] = pair(a, b, op); c = decCmp(x.d, y.d); }
  return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0;
}

const truth = (v: Val, what: string): boolean => {
  if (typeof v !== 'boolean') throw new Unevaluated(`${what} must be true or false, not ${describe(v)}.`);
  return v;
};

/** How far `addDays` may move a day: a hundred years either way, so the
 *  day it gives is still written yyyy-MM-dd. */
const MAX_DAYS = 36_600;

/** A calendar day (`yyyy-MM-dd`) as a whole number of days, or why it is not one. */
function calendarDay(v: Val, fn: string): number {
  const day = typeof v === 'string' ? dayOf(v) : null;
  if (day == null) throw new Unevaluated(`“${fn}” takes days written yyyy-MM-dd, not ${typeof v === 'string' ? JSON.stringify(v) : describe(v)}.`);
  return day;
}

/** A whole number of days written yyyy-MM-dd (UTC). */
const dayText = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);

/** How far `addMonths` may move a day: a hundred years either way, as `addDays`. */
const MAX_MONTHS = 1_200;

/** The day a value is written on, as a whole number of days: a calendar day
 *  (`yyyy-MM-dd`), or the day of a time as written (its clock, not UTC's). */
function writtenDay(v: Val, fn: string): number {
  const day = typeof v === 'string' ? dayOf(v) : null;
  if (day != null) return day;
  if (typeof v === 'string' && TIME.test(v)) return Math.floor(momentOf(v, fn).clock / 86_400_000);
  throw new Unevaluated(`“${fn}” reads a day written yyyy-MM-dd or a time written yyyy-MM-dd HH:mm, not ${typeof v === 'string' ? JSON.stringify(v) : describe(v)}.`);
}

/** A day some months on. A day the month it lands in does not have becomes
 *  that month's last day (01-31 one month on is 02-28, or 02-29). */
function monthsOn(day: number, months: number, fn: string): string {
  const d = new Date(day * 86_400_000);
  const at = d.getUTCFullYear() * 12 + d.getUTCMonth() + months;
  const year = Math.floor(at / 12), month = at - year * 12;
  // setUTCFullYear, not Date.UTC, which reads the years 0–99 as 1900–1999.
  const out = new Date(0);
  out.setUTCFullYear(year, month + 1, 0);
  out.setUTCDate(Math.min(d.getUTCDate(), out.getUTCDate()));
  const text = out.toISOString().slice(0, 10);
  if (dayOf(text) == null) throw new Unevaluated(`“${fn}” goes past the days yyyy-MM-dd can write.`);
  return text;
}

/** A time as written: `yyyy-MM-dd HH:mm` or ISO 8601, seconds and an offset
 *  from UTC optional. */
const TIME = /^(\d{4}-\d{2}-\d{2})([T ])(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** A time read: the clock as written (milliseconds, as if it were UTC), the
 *  offset written with it (minutes, null when none), and how it was written,
 *  so a time worked out from it is written the same way. */
interface Moment { clock: number; offset: number | null; zone: string; sep: string; seconds: boolean; millis: boolean }

function momentOf(v: Val, fn: string): Moment {
  const m = typeof v === 'string' ? TIME.exec(v) : null;
  const clock = m ? Date.UTC(+m[1].slice(0, 4), +m[1].slice(5, 7) - 1, +m[1].slice(8, 10), +m[3], +m[4], +(m[5] ?? 0), +(m[6] ?? '0').padEnd(3, '0')) : NaN;
  // Date.UTC rolls 25:00 or 02-30 over to the next hour or month; a time that
  // does not write back the same was never one.
  const valid = m && Number.isFinite(clock) && new Date(clock).toISOString().slice(0, 16) === `${m[1]}T${m[3]}:${m[4]}` && +(m[5] ?? 0) < 60;
  if (!m || !valid) {
    throw new Unevaluated(`“${fn}” takes times written yyyy-MM-dd HH:mm or in ISO 8601, not ${typeof v === 'string' ? JSON.stringify(v) : describe(v)}.`);
  }
  const zone = m[7] ?? '';
  const offset = zone === '' ? null : zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (+zone.slice(1, 3) * 60 + +zone.slice(-2));
  return { clock, offset, zone, sep: m[2], seconds: m[5] !== undefined, millis: m[6] !== undefined };
}

/** A time written the way `like` was. */
function momentText(clock: number, like: Moment, fn: string): string {
  const iso = new Date(clock).toISOString();
  if (!/^\d{4}-/.test(iso)) throw new Unevaluated(`“${fn}” goes past the years yyyy can write.`);
  const ms = clock % 1000 !== 0 || like.millis;
  const s = ms || clock % 60_000 !== 0 || like.seconds;
  return `${iso.slice(0, 10)}${like.sep}${iso.slice(11, s ? (ms ? 23 : 19) : 16)}${like.zone}`;
}

/** A length of time in min or h as milliseconds, or why it is not one. */
function lengthMillis(v: Val, fn: string): number {
  const minutes = inMinutes(v);
  if (!minutes) throw new Unevaluated(`“${fn}” takes a length of time in min or h, not ${describe(v)}.`);
  const ms = decMul(minutes, { n: BigInt(60_000), s: 0 });
  if (ms.s !== 0) throw new Unevaluated(`“${fn}” takes a length of time in whole milliseconds.`);
  if ((ms.n < BIG.zero ? -ms.n : ms.n) > BigInt(MAX_DAYS) * BigInt(86_400_000)) {
    throw new Unevaluated(`“${fn}” moves a time at most ${MAX_DAYS} days either way.`);
  }
  return Number(ms.n);
}

/** A rule's value as the evaluation holds it. */
function fromNormValue(v: NormValue): Val {
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  const d = decOf(v.amount);
  if (!d) throw new Unevaluated(`The amount “${v.amount}” is not a number.`);
  if ('currency' in v) return { t: 'money', d, currency: v.currency };
  if ('unit' in v) return { t: 'qty', d, unit: v.unit };
  return num(d);
}

/** What the record a rule is applied to, and the ledger around it, offer. */
export interface NormContext {
  /** The day the record is about (`yyyy-MM-dd`): each rule's version is the one in effect on it. */
  day: string;
  /** The record a reference points at, by id; null when there is none. */
  record?: (id: string) => { type: string; id: string; fields: Record<string, unknown>; stage?: string } | null;
  /** The current records of a type, for rules that read a whole type. Each
   *  carries its stage (`claim` or `confirmed`) where the ledger knows it,
   *  so `confirmed(…)` counts only those approved. */
  records?: (type: string) => { id: string; fields: Record<string, unknown>; stage?: string }[];
  /** The proposed corrections of a confirmed record still waiting in their
   *  approval, which replace it once confirmed (matchProblems reads them). */
  proposals?: (id: string) => { id: string; fields: Record<string, unknown> }[];
}

interface Scope {
  /** The type whose fields are names here. */
  type: TypeDef | null;
  fields: Record<string, unknown>;
  /** Names a macro gave to each item. */
  names: Map<string, Val>;
}

/** A rule that holds a value, and the version of it an evaluation read. */
export interface ReadRule {
  rule: string;
  version: number;
}

/** Rule key → the version read, kept as an evaluation reads them. */
type Reads = Map<string, number>;

/** Pure. The rules in `reads`, in key order. */
function readList(reads: Reads): ReadRule[] {
  return [...reads].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([rule, version]) => ({ rule, version }));
}

/** Pure. The rules of several lists, each once, in key order. */
export function mergeReads(...lists: readonly (readonly ReadRule[] | undefined)[]): ReadRule[] {
  const reads: Reads = new Map();
  for (const list of lists) for (const r of list ?? []) reads.set(r.rule, r.version);
  return readList(reads);
}

class Evaluator {
  private depth = 0;
  /** `reads`: where the rules holding a value that the evaluation reads are
   *  kept, each with the version in effect on the day, so a record can tell
   *  which versions it was worked out from. */
  constructor(private readonly def: FunctionDefinition, private readonly ctx: NormContext, private readonly reads?: Reads) {}

  scope(type: TypeDef | null, fields: Record<string, unknown>): Scope {
    return { type, fields, names: new Map() };
  }

  private enter<T>(what: string, run: () => T): T {
    if (++this.depth > MAX_EVAL_DEPTH) throw new Unevaluated(`${what} too deeply.`);
    try {
      return run();
    } finally {
      this.depth--;
    }
  }

  /** A field of a record as the evaluation holds it. */
  private field(type: TypeDef, fields: Record<string, unknown>, key: string): Val {
    const f = type.fields.find((x) => x.key === key);
    if (!f) throw new Unevaluated(`“${key}” is not a field of ${type.key}.`);
    const raw = fields[key];
    if (raw === undefined || raw === null || raw === '') throw new Unevaluated(`The record of ${type.key} has no “${key}”.`);
    const amount = (x: unknown): Dec => {
      const d = typeof x === 'string' || typeof x === 'number' ? decOf(String(x)) : null;
      if (!d) throw new Unevaluated(`“${key}” holds ${JSON.stringify(x)}, which is not a number.`);
      return d;
    };
    const obj = typeof raw === 'object' ? raw as Record<string, unknown> : null;
    switch (f.type) {
      case 'money':
        if (!obj || typeof obj.currency !== 'string') throw new Unevaluated(`“${key}” is not an amount with a currency.`);
        return { t: 'money', d: amount(obj.amount), currency: obj.currency };
      case 'quantity': {
        const unit = storedUnit(f, raw);
        if (unit == null) throw new Unevaluated(`“${key}” is not a quantity in a unit it takes.`);
        return { t: 'qty', d: amount(obj ? obj.amount : raw), unit };
      }
      case 'number':
        return num(amount(raw));
      case 'boolean':
        if (typeof raw !== 'boolean') throw new Unevaluated(`“${key}” is not true or false.`);
        return raw;
      case 'ref': {
        const id = String(raw);
        const target = this.ctx.record?.(id) ?? null;
        if (!target) throw new Unevaluated(`“${key}” points at ${id}, a record that cannot be read.`);
        const want = this.def.types.find((t) => t.key === f.ref);
        if (!want || target.type !== want.key) throw new Unevaluated(`“${key}” points at a record of ${target.type}, not of ${f.ref ?? 'its type'}.`);
        return { t: 'record', type: want, fields: target.fields, id: target.id, stage: target.stage };
      }
      default:
        return typeof raw === 'string' ? raw : JSON.stringify(raw);
    }
  }

  /** The value of a rule named in an expression, on the record's day. */
  private norm(key: string, scope: Scope): Val {
    const n = normOn(this.def, key, this.ctx.day);
    if (!n) throw new Unevaluated(`Rule “${key}” has no version in effect on ${this.ctx.day}.`);
    if (n.value !== undefined) {
      this.reads?.set(n.key, n.version);
      return fromNormValue(n.value);
    }
    if (n.expr === undefined) throw new Unevaluated(`Rule “${key}” has neither a value nor an expression.`);
    const parsed = parseExpression(n.expr);
    if (!parsed.ok) throw new Unevaluated(`The expression of rule “${key}” cannot be read.`);
    // A rule on the record's own type reads its fields; any other, only rules and types.
    const inner = n.on === undefined || n.on === scope.type?.key ? { ...scope, names: new Map<string, Val>() } : this.scope(null, {});
    return this.enter('Rules use each other', () => this.eval(parsed.expr, inner));
  }

  private lookup(name: string, scope: Scope): Val {
    const named = scope.names.get(name);
    if (named !== undefined || scope.names.has(name)) return named as Val;
    if (scope.type?.fields.some((f) => f.key === name)) return this.field(scope.type, scope.fields, name);
    if (this.def.norms.some((n) => n.key === name)) return this.norm(name, scope);
    const t = this.def.types.find((x) => x.key === name);
    if (t) return { t: 'collection', type: t };
    throw new Unevaluated(`“${name}” is not a field, a rule or a type.`);
  }

  private items(v: Val, what: string): Val[] {
    if (isKind(v, 'list')) return v.items;
    if (isKind(v, 'collection')) {
      if (!this.ctx.records) throw new Unevaluated(`The records of ${v.type.key} cannot be read here.`);
      const type = v.type;
      return this.ctx.records(type.key).map((r): Val => ({ t: 'record', type, fields: r.fields, id: r.id, stage: r.stage }));
    }
    throw new Unevaluated(`${what} needs a list, not ${describe(v)}.`);
  }

  private places(args: Expr[], scope: Scope, fn: string): number {
    if (args.length < 2) return 0;
    const p = this.eval(args[1], scope);
    if (!isKind(p, 'num') || p.d.s !== 0 || p.d.n < BigInt(-12) || p.d.n > BigInt(20)) {
      throw new Unevaluated(`The places of “${fn}” must be a whole number from -12 to 20.`);
    }
    return Number(p.d.n);
  }

  private extreme(values: Val[], fn: 'min' | 'max'): Val {
    if (!values.length) throw new Unevaluated(`“${fn}” of nothing has no value.`);
    if (values.every((v) => typeof v === 'string')) {
      return (values as string[]).reduce((a, b) => ((fn === 'min' ? b < a : b > a) ? b : a));
    }
    let best = values[0];
    if (!isNumeric(best)) throw new Unevaluated(`“${fn}” takes numbers or amounts, not ${describe(best)}.`);
    for (const v of values.slice(1)) {
      const [a, b] = pair(best, v, fn);
      const c = decCmp(b.d, a.d);
      // Both sides now carry the amount's currency, so a plain number that
      // wins does not lose it (`max(net - threshold, 0)` stays an amount).
      best = (fn === 'min' ? c < 0 : c > 0) ? b : a;
    }
    return best;
  }

  private sum(list: Val[]): Val {
    return list.reduce((acc: Val, v) => (acc === null ? v : arithmetic('+', acc, v)), null) ?? whole(0);
  }

  private size(v: Val): Val {
    if (typeof v === 'string') return whole([...v].length);
    if (isKind(v, 'map')) return whole(v.entries.size);
    return whole(this.items(v, '“size”').length);
  }

  private call(expr: Extract<Expr, { k: 'call' }>, scope: Scope): Val {
    const { fn, args } = expr;
    if (expr.target && MACROS.has(fn)) {
      const list = this.items(this.eval(expr.target, scope), `“${fn}”`);
      const [item, ...rest] = args;
      if (!item || item.k !== 'ident' || rest.length === 0) throw new Unevaluated(`“${fn}” needs a name for each item and a condition.`);
      const at = (v: Val): Scope => ({ ...scope, names: new Map(scope.names).set(item.name, v) });
      const test = (v: Val) => truth(this.eval(rest[0], at(v)), `The condition of “${fn}”`);
      switch (fn) {
        case 'all': return list.every(test);
        case 'exists': return list.some(test);
        case 'exists_one': return list.filter(test).length === 1;
        case 'filter': return { t: 'list', items: list.filter(test) };
        default:
          return { t: 'list', items: (rest.length > 1 ? list.filter(test) : list).map((v) => this.eval(rest[rest.length - 1], at(v))) };
      }
    }
    if (expr.target) {
      const self = this.eval(expr.target, scope);
      if (fn === 'size') return this.size(self);
      if (typeof self === 'string' && (fn === 'contains' || fn === 'startsWith' || fn === 'endsWith') && args.length === 1) {
        const a = this.eval(args[0], scope);
        if (typeof a !== 'string') throw new Unevaluated(`“${fn}” takes text.`);
        return fn === 'contains' ? self.includes(a) : fn === 'startsWith' ? self.startsWith(a) : self.endsWith(a);
      }
      if ((fn === 'getFullYear' || fn === 'getMonth' || fn === 'getDayOfMonth' || fn === 'getDayOfWeek') && args.length === 0) {
        const d = new Date(writtenDay(self, fn) * 86_400_000);
        return whole(fn === 'getFullYear' ? d.getUTCFullYear() : fn === 'getMonth' ? d.getUTCMonth() + 1 : fn === 'getDayOfMonth' ? d.getUTCDate() : d.getUTCDay());
      }
      throw new Unevaluated(`“${fn}” on ${describe(self)} is not worked out by the ledger yet.`);
    }
    if (fn === 'has') {
      const [a] = args;
      // The record's own field by name: whether it holds a value, as of a record below.
      if (a?.k === 'ident' && !scope.names.has(a.name) && scope.type?.fields.some((f) => f.key === a.name)) {
        const v = scope.fields[a.name];
        return v !== undefined && v !== null && v !== '';
      }
      if (!a || a.k !== 'select') throw new Unevaluated('“has” takes a field, such as has(field) or has(x.field).');
      const owner = this.eval(a.operand, scope);
      if (isKind(owner, 'record')) {
        const v = owner.fields[a.field];
        return v !== undefined && v !== null && v !== '';
      }
      if (isKind(owner, 'map')) return owner.entries.has(a.field);
      throw new Unevaluated(`“has” cannot look into ${describe(owner)}.`);
    }
    if (args.length < 1) throw new Unevaluated(`“${fn}” needs a value.`);
    const first = () => this.eval(args[0], scope);
    switch (fn) {
      case 'dyn':
        return first();
      case 'floor':
      case 'ceil':
      case 'round': {
        const v = first();
        if (!isNumeric(v)) throw new Unevaluated(`“${fn}” takes a number or an amount, not ${describe(v)}.`);
        return like(v, decRound(v.d, this.places(args, scope, fn), fn));
      }
      case 'abs': {
        const v = first();
        if (!isNumeric(v)) throw new Unevaluated(`“abs” takes a number or an amount, not ${describe(v)}.`);
        return like(v, v.d.n < BIG.zero ? decNeg(v.d) : v.d);
      }
      case 'min':
      case 'max': {
        const vs = args.map((a) => this.eval(a, scope));
        return this.extreme(vs.length === 1 ? this.items(vs[0], `“${fn}”`) : vs, fn);
      }
      case 'sum':
        return this.sum(this.items(first(), '“sum”'));
      case 'count':
        return whole(this.items(first(), '“count”').length);
      case 'confirmed': {
        if (args.length !== 1) throw new Unevaluated('“confirmed” takes the records of a type.');
        const list = this.items(first(), '“confirmed”');
        return {
          t: 'list',
          items: list.filter((v) => {
            if (!isKind(v, 'record')) throw new Unevaluated(`“confirmed” takes records, not ${describe(v)}.`);
            // A record whose stage is not given is not taken for either.
            if (v.stage === undefined) throw new Unevaluated(`Whether the records of ${v.type.key} are confirmed cannot be read here.`);
            return v.stage === 'confirmed';
          }),
        };
      }
      case 'avg': {
        const list = this.items(first(), '“avg”');
        if (!list.length) throw new Unevaluated('“avg” of nothing has no value.');
        return arithmetic('/', this.sum(list), whole(list.length));
      }
      case 'size':
        return this.size(first());
      case 'int':
      case 'double': {
        const v = first();
        const d = typeof v === 'string' ? decOf(v) : isNumeric(v) ? v.d : null;
        if (!d) throw new Unevaluated(`“${fn}” cannot read ${describe(v)}.`);
        return num(fn === 'int' ? decRound(d, 0, 'trunc') : d);
      }
      case 'string': {
        const v = first();
        if (typeof v === 'string') return v;
        if (typeof v === 'boolean') return String(v);
        if (isNumeric(v)) return decText(v.d);
        throw new Unevaluated(`“string” cannot write ${describe(v)}.`);
      }
      case 'bool': {
        const v = first();
        if (typeof v === 'boolean') return v;
        if (v === 'true' || v === 'false') return v === 'true';
        throw new Unevaluated(`“bool” cannot read ${describe(v)}.`);
      }
      case 'addDays': {
        if (args.length !== 2) throw new Unevaluated('“addDays” takes a day and a number of days.');
        const day = calendarDay(first(), fn);
        const n = this.eval(args[1], scope);
        if (!isKind(n, 'num') || n.d.s !== 0 || n.d.n < BigInt(-MAX_DAYS) || n.d.n > BigInt(MAX_DAYS)) {
          throw new Unevaluated(`The days of “addDays” must be a whole number from -${MAX_DAYS} to ${MAX_DAYS}.`);
        }
        const out = dayText(day + Number(n.d.n));
        if (dayOf(out) == null) throw new Unevaluated('“addDays” goes past the days yyyy-MM-dd can write.');
        return out;
      }
      case 'addMonths':
      case 'addYears': {
        const what = fn === 'addMonths' ? 'months' : 'years';
        if (args.length !== 2) throw new Unevaluated(`“${fn}” takes a day and a number of ${what}.`);
        const day = calendarDay(first(), fn);
        const n = this.eval(args[1], scope);
        const most = fn === 'addMonths' ? MAX_MONTHS : MAX_MONTHS / 12;
        if (!isKind(n, 'num') || n.d.s !== 0 || n.d.n < BigInt(-most) || n.d.n > BigInt(most)) {
          throw new Unevaluated(`The ${what} of “${fn}” must be a whole number from -${most} to ${most}.`);
        }
        return monthsOn(day, Number(n.d.n) * (fn === 'addMonths' ? 1 : 12), fn);
      }
      case 'daysBetween': {
        if (args.length !== 2) throw new Unevaluated('“daysBetween” takes two days.');
        const from = calendarDay(first(), fn);
        return whole(calendarDay(this.eval(args[1], scope), fn) - from);
      }
      case 'minutesBetween': {
        if (args.length !== 2) throw new Unevaluated('“minutesBetween” takes two times.');
        const a = momentOf(first(), fn);
        const b = momentOf(this.eval(args[1], scope), fn);
        // A time with no offset is on a clock nobody named; set against one
        // with an offset, the minutes between them are a guess.
        if ((a.offset === null) !== (b.offset === null)) {
          throw new Unevaluated('“minutesBetween” cannot take a time with an offset from UTC and one without.');
        }
        const ms = (b.clock - (b.offset ?? 0) * 60_000) - (a.clock - (a.offset ?? 0) * 60_000);
        const d = ms % 60_000 === 0 ? { n: BigInt(ms / 60_000), s: 0 } : decDiv({ n: BigInt(ms), s: 0 }, { n: BigInt(60_000), s: 0 });
        return { t: 'qty', d: tidy(d), unit: 'min' };
      }
      case 'addMinutes': {
        if (args.length !== 2) throw new Unevaluated('“addMinutes” takes a time and a length of time.');
        const t = momentOf(first(), fn);
        return momentText(t.clock + lengthMillis(this.eval(args[1], scope), fn), t, fn);
      }
      case 'floorTo': {
        if (args.length !== 2) throw new Unevaluated('“floorTo” takes a value and the step to cut it down to.');
        const [x, y] = pair(first(), this.eval(args[1], scope), fn);
        if (y.d.n <= BIG.zero) throw new Unevaluated('The step of “floorTo” must be more than zero.');
        const s = Math.max(x.d.s, y.d.s);
        const X = scaled(x.d, s), Y = scaled(y.d, s);
        let q = X / Y;
        if (X % Y !== BIG.zero && X < BIG.zero) q -= BIG.one;
        return like(x, tidy({ n: q * Y, s }));
      }
    }
    throw new Unevaluated(`“${fn}” is not worked out by the ledger yet.`);
  }

  eval(expr: Expr, scope: Scope): Val {
    switch (expr.k) {
      case 'lit': {
        if (typeof expr.value !== 'number') return expr.value;
        const d = decOf(String(expr.value));
        if (!d) throw new Unevaluated(`${expr.value} is not a number the ledger can hold.`);
        return num(d);
      }
      case 'ident':
        return this.lookup(expr.name, scope);
      case 'select': {
        const owner = this.eval(expr.operand, scope);
        if (isKind(owner, 'record')) {
          const type = owner.type;
          return this.enter('References point at each other', () => this.field(type, owner.fields, expr.field));
        }
        if (isKind(owner, 'map')) {
          if (!owner.entries.has(expr.field)) throw new Unevaluated(`The map has no “${expr.field}”.`);
          return owner.entries.get(expr.field)!;
        }
        // An amount's parts, as the stored form names them.
        if (isNumeric(owner) && expr.field === 'amount') return num(owner.d);
        if (isKind(owner, 'money') && expr.field === 'currency') return owner.currency;
        if (isKind(owner, 'qty') && expr.field === 'unit') return owner.unit;
        throw new Unevaluated(`“.${expr.field}” cannot be read from ${describe(owner)}.`);
      }
      case 'call':
        return this.call(expr, scope);
      case 'index': {
        const owner = this.eval(expr.operand, scope);
        const index = this.eval(expr.index, scope);
        if (isKind(owner, 'map')) {
          if (typeof index !== 'string' || !owner.entries.has(index)) throw new Unevaluated(`The map has no “${String(index)}”.`);
          return owner.entries.get(index)!;
        }
        const list = this.items(owner, 'An index');
        if (!isKind(index, 'num') || index.d.s !== 0) throw new Unevaluated('An index must be a whole number.');
        const i = Number(index.d.n);
        if (i < 0 || i >= list.length) throw new Unevaluated(`Item ${i} is past the end of the list.`);
        return list[i];
      }
      case 'list':
        return { t: 'list', items: expr.items.map((i) => this.eval(i, scope)) };
      case 'map': {
        const entries = new Map<string, Val>();
        for (const { key, value } of expr.entries) {
          const k = this.eval(key, scope);
          if (typeof k !== 'string') throw new Unevaluated('A map key must be text.');
          entries.set(k, this.eval(value, scope));
        }
        return { t: 'map', entries };
      }
      case 'unary': {
        const v = this.eval(expr.operand, scope);
        if (expr.op === '!') return !truth(v, '“!”');
        if (!isNumeric(v)) throw new Unevaluated(`“-” cannot take ${describe(v)}.`);
        return like(v, decNeg(v.d));
      }
      case 'cond':
        return truth(this.eval(expr.test, scope), 'The test of “? :”') ? this.eval(expr.then, scope) : this.eval(expr.otherwise, scope);
      case 'binary': {
        const { op } = expr;
        if (op === '&&' || op === '||') {
          // CEL's: a side that settles it wins even when the other cannot be worked out.
          const settles = op === '||';
          let left: boolean | Unevaluated;
          try {
            left = truth(this.eval(expr.left, scope), `The left of “${op}”`);
          } catch (e) {
            if (!(e instanceof Unevaluated)) throw e;
            left = e;
          }
          if (left === settles) return settles;
          const right = truth(this.eval(expr.right, scope), `The right of “${op}”`);
          if (right === settles) return settles;
          if (left instanceof Unevaluated) throw left;
          return !settles;
        }
        const a = this.eval(expr.left, scope);
        const b = this.eval(expr.right, scope);
        switch (op) {
          case '==': return equal(a, b);
          case '!=': return !equal(a, b);
          case '<': case '<=': case '>': case '>=': return compare(op, a, b);
          case 'in':
            if (isKind(b, 'map')) {
              if (typeof a !== 'string') throw new Unevaluated('“in” a map takes text on its left.');
              return b.entries.has(a);
            }
            return this.items(b, '“in”').some((x) => equal(a, x));
          default: return arithmetic(op, a, b);
        }
      }
    }
  }
}

/** A value written as a field of `field`'s type, or why it cannot be. */
function toField(field: FieldDef, v: Val): unknown {
  const bad = () => new Unevaluated(`The value is ${describe(v)}, which “${field.key}” (${field.type}) cannot hold.`);
  switch (field.type) {
    case 'money': {
      if (!isNumeric(v) || v.t === 'qty') throw bad();
      const currency = v.t === 'money' ? v.currency : field.currency;
      if (!currency) throw new Unevaluated(`The value is a plain number, and “${field.key}” has no currency of its own to give it.`);
      if (field.currency && currency !== field.currency) throw new Unevaluated(`The value is in ${currency}, and “${field.key}” holds ${field.currency}.`);
      return { amount: decText(v.d), currency };
    }
    case 'quantity': {
      if (!isNumeric(v) || v.t === 'money') throw bad();
      const unit = quantityUnit(field, v.t === 'qty' ? v.unit : undefined);
      // A length of time goes into a field that holds another time unit when
      // it converts exactly (90 min into h is 1.5 h; 7 min is not written).
      const minutes = unit == null ? inMinutes(v) : null;
      if (minutes) {
        for (const [u, per] of TIME_UNITS) {
          if (quantityUnit(field, u) == null) continue;
          const d = decDiv(minutes, { n: BigInt(per), s: 0 });
          if (decCmp(decMul(d, { n: BigInt(per), s: 0 }), minutes) === 0) return { amount: decText(d), unit: u };
        }
      }
      if (unit == null) {
        if (v.t === 'qty') throw bad();
        throw new Unevaluated(`The value is a plain number, and “${field.key}” has no unit of its own to give it.`);
      }
      return { amount: decText(v.d), unit };
    }
    case 'number':
      if (!isKind(v, 'num')) throw bad();
      return decText(v.d);
    case 'boolean':
      if (typeof v !== 'boolean') throw bad();
      return v;
    case 'date':
      if (typeof v !== 'string' || dayOf(v) == null) throw bad();
      return v;
    case 'choice':
      if (typeof v !== 'string' || !(field.options ?? []).includes(v)) throw bad();
      return v;
    default:
      if (typeof v !== 'string') throw bad();
      return v;
  }
}

/** Two stored values of one field are the same value (`30000` and `30000.00` are). */
export function sameStored(field: FieldDef, a: unknown, b: unknown): boolean {
  const part = (x: unknown, k: string) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined);
  if (field.type === 'money' || field.type === 'quantity' || field.type === 'number') {
    const amountOf = (x: unknown) => (field.type === 'number' ? x : part(x, 'amount'));
    const x = decOf(String(amountOf(a) ?? '')), y = decOf(String(amountOf(b) ?? ''));
    if (field.type === 'quantity' && x && y) {
      // 90 min and 1.5 h are the same length of time.
      const ua = storedUnit(field, a), ub = storedUnit(field, b);
      const mx = ua ? inMinutes({ t: 'qty', d: x, unit: ua }) : null, my = ub ? inMinutes({ t: 'qty', d: y, unit: ub }) : null;
      if (mx && my) return decCmp(mx, my) === 0;
    }
    return !!x && !!y && decCmp(x, y) === 0 && (field.type !== 'money' || part(a, 'currency') === part(b, 'currency'))
      && (field.type !== 'quantity' || storedUnit(field, a) === storedUnit(field, b));
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/** What one rule made of one record. */
export interface NormOutcome {
  rule: string;
  version: number;
  label?: string;
  /** The field a rule that fills one fills. */
  field?: string;
  /** derived: it filled the field. kept / broken: the record keeps the rule
   *  or does not. unevaluated: it could not be worked out (`reason`). */
  status: 'derived' | 'kept' | 'broken' | 'unevaluated';
  /** What the rule gives the field, as stored. */
  value?: unknown;
  /** What the record gave the field instead, when the rule gives another. */
  given?: unknown;
  /** A broken rule that refuses the claim. */
  refuse?: boolean;
  reason?: string;
  /** The rules holding a value its expression read, with their versions on
   *  the day (only those it reached: `a ? x : y` reads one side). */
  read?: ReadRule[];
}

export interface NormEvaluation {
  day: string;
  /** The record's fields with what the rules filled. */
  fields: Record<string, unknown>;
  outcomes: NormOutcome[];
}

/** The rules on `typeKey` in effect on `day`, one version per key. */
function rulesOn(def: FunctionDefinition, typeKey: string, day: string): NormDef[] {
  const keys = [...new Set(def.norms.filter((n) => n.on === typeKey && n.expr !== undefined).map((n) => n.key))];
  return keys.map((k) => normOn(def, k, day)).filter((n): n is NormDef => !!n && n.on === typeKey && n.expr !== undefined);
}

/** Pure. Whether applying the rules on `typeKey` may read other records (a
 *  reference's fields, or a whole type), so the ledger knows to read them. */
export function rulesReadRecords(def: FunctionDefinition, typeKey: string): boolean {
  const type = def.types.find((t) => t.key === typeKey);
  if (!type) return false;
  return namesReadRecords(def, type, [], def.norms.filter((n) => n.on === typeKey).map((n) => n.key));
}

/** Pure. Whether working out which steps of its approval a claim of
 *  `typeKey` goes through may read other records (approvalRoute). */
function conditionsReadRecords(def: FunctionDefinition, typeKey: string): boolean {
  const type = def.types.find((t) => t.key === typeKey);
  const approval = approvalOf(def, typeKey);
  if (!type || !approval) return false;
  const names: string[] = [];
  const refs = type.fields.filter((f) => f.type === 'ref').map((f) => f.key);
  for (const step of approval.steps) {
    const parsed = step.when === undefined ? null : parseExpression(step.when);
    if (!parsed?.ok) continue;
    // `was` is a record of the type: through it, its references.
    for (const name of identNames(parsed.expr)) names.push(...(name === 'was' ? refs : name === 'corrects' ? [] : [name]));
  }
  return namesReadRecords(def, type, names, []);
}

/** Whether these names, or the rules they and `rules` name, read a
 *  reference of `type` or a whole type. */
function namesReadRecords(def: FunctionDefinition, type: TypeDef, names: readonly string[], rules: readonly string[]): boolean {
  const refs = new Set(type.fields.filter((f) => f.type === 'ref').map((f) => f.key));
  const typeKeys = new Set(def.types.map((t) => t.key));
  const queue = [...rules];
  for (const name of names) {
    if (typeKeys.has(name) || refs.has(name)) return true;
    if (def.norms.some((x) => x.key === name)) queue.push(name);
  }
  // Rules named from these rules count too, whatever type they are on.
  const seen = new Set<string>();
  while (queue.length) {
    const key = queue.pop()!;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const n of def.norms.filter((x) => x.key === key && x.expr !== undefined)) {
      const parsed = parseExpression(n.expr!);
      if (!parsed.ok) continue;
      for (const name of identNames(parsed.expr)) {
        if (typeKeys.has(name) || refs.has(name)) return true;
        if (def.norms.some((x) => x.key === name)) queue.push(name);
      }
    }
  }
  return false;
}

/**
 * Pure. Applies the rules on a record's type, each in the version in effect
 * on `ctx.day`. Rules that fill a field run first, each after the rules
 * whose fields it reads; a field the record already gives is kept and
 * checked against the rule's value instead. Then the checks run on the
 * filled record.
 */
export function evaluateNorms(def: FunctionDefinition, typeKey: string, given: Record<string, unknown>, ctx: NormContext): NormEvaluation {
  const type = def.types.find((t) => t.key === typeKey);
  const fields: Record<string, unknown> = { ...given };
  const outcomes: NormOutcome[] = [];
  if (!type || dayOf(ctx.day) == null) return { day: ctx.day, fields, outcomes };
  const rules = rulesOn(def, typeKey, ctx.day);
  const fillers = rules.filter((n) => n.derive !== undefined && type.fields.some((f) => f.key === n.derive && f.type !== 'ref'));
  const checks = rules.filter((n) => n.derive === undefined);
  const base = (n: NormDef): Pick<NormOutcome, 'rule' | 'version' | 'label'> => ({ rule: n.key, version: n.version, ...(n.label ? { label: n.label } : {}) });
  const parsed = new Map(rules.map((n) => [n.key, parseExpression(n.expr!)]));

  // Fillers in the order their fields are needed: each pass runs those that
  // read no field a filler still to run fills, directly or through a rule
  // they name (`total = gross`, `gross = net + tax`).
  const namesOf = (expr: string | undefined) => {
    const p = expr === undefined ? null : parseExpression(expr);
    return p?.ok ? identNames(p.expr) : new Set<string>();
  };
  const reads = new Map(fillers.map((n) => {
    const all = namesOf(n.expr);
    for (const queue = [...all]; queue.length; ) {
      const named = normOn(def, queue.pop()!, ctx.day);
      if (!named || named.value !== undefined) continue;
      for (const name of namesOf(named.expr)) if (!all.has(name)) { all.add(name); queue.push(name); }
    }
    return [n.key, all];
  }));
  const order: NormDef[] = [];
  for (let left = [...fillers]; left.length; ) {
    const ready = left.filter((n) => !left.some((o) => o !== n && reads.get(n.key)!.has(o.derive!)));
    // A circle cannot be published; should one come in anyway, run the rest as they are.
    const take = ready.length ? ready : left;
    order.push(...take);
    left = left.filter((n) => !take.includes(n));
  }

  const run = (n: NormDef, outcome: (value: Val) => NormOutcome) => {
    const p = parsed.get(n.key)!;
    const reads: Reads = new Map();
    const withReads = (o: NormOutcome): NormOutcome => (reads.size ? { ...o, read: readList(reads) } : o);
    try {
      if (!p.ok) throw new Unevaluated('The expression cannot be read.');
      const ev = new Evaluator(def, ctx, reads);
      outcomes.push(withReads(outcome(ev.eval(p.expr, ev.scope(type, fields)))));
    } catch (e) {
      if (!(e instanceof Unevaluated || e instanceof RangeError)) throw e;
      outcomes.push(withReads({
        ...base(n), ...(n.derive !== undefined ? { field: n.derive } : {}), status: 'unevaluated',
        reason: e instanceof Unevaluated ? e.message : 'The expression is too deep to work out.',
      }));
    }
  };

  for (const n of order) {
    const field = type.fields.find((f) => f.key === n.derive)!;
    run(n, (v) => {
      const value = toField(field, v);
      const had = fields[field.key];
      if (had === undefined || had === null || had === '') {
        fields[field.key] = value;
        return { ...base(n), field: field.key, status: 'derived', value };
      }
      if (sameStored(field, had, value)) return { ...base(n), field: field.key, status: 'kept', value };
      return { ...base(n), field: field.key, status: 'broken', value, given: had, ...(n.refuse ? { refuse: true } : {}) };
    });
  }
  for (const n of checks) {
    run(n, (v) => {
      const kept = truth(v, 'A rule that fills no field');
      return { ...base(n), status: kept ? 'kept' : 'broken', ...(!kept && n.refuse ? { refuse: true } : {}) };
    });
  }
  return { day: ctx.day, fields, outcomes };
}

/** The approval of a type, as the ledger reads it: the first with steps. */
export function approvalOf(def: FunctionDefinition, typeKey: string): ApprovalDef | null {
  return def.approvals.find((a) => a.type === typeKey && a.steps.length > 0) ?? null;
}

/** How one step's condition came out for a claim. */
export interface RouteStep {
  /** The step's number in the approval, from 1. */
  step: number;
  label?: string;
  when: string;
  /** true: the condition holds; false: it does not; null: it could not be
   *  worked out (`reason`), and the step is gone through. */
  holds: boolean | null;
  reason?: string;
}

/** Which steps of its type's approval a claim goes through. */
export interface ApprovalRoute {
  approval: string;
  /** The steps' numbers, from 1, in order. */
  steps: number[];
  /** Each conditional step and how its condition came out. */
  conditions: RouteStep[];
  /** No step's condition held, so the claim goes through every step. */
  every?: true;
}

/**
 * Pure. Which steps of its type's approval a claim with these fields (as
 * the rules filled them) goes through, the conditions read as a rule on
 * the type reads its expression, on `ctx.day`. A step without a condition
 * is always gone through. A condition that cannot be worked out keeps its
 * step: more people look, never fewer. A claim no step is left for goes
 * through every step. Null when the type has no approval or no step has a
 * condition: then every claim goes through every step, which is what the
 * ledger does with a claim that carries no route.
 *
 * `corrects` is the confirmed record's fields when the claim is a proposed
 * correction of it (STEP_NAMES: `corrects` and `was`).
 */
export function approvalRoute(def: FunctionDefinition, typeKey: string, fields: Record<string, unknown>, ctx: NormContext, corrects?: Record<string, unknown> | null): ApprovalRoute | null {
  const approval = approvalOf(def, typeKey);
  const type = def.types.find((t) => t.key === typeKey);
  if (!approval || !type || !approval.steps.some((s) => s.when !== undefined)) return null;
  const steps: number[] = [];
  const conditions: RouteStep[] = [];
  approval.steps.forEach((s, i) => {
    if (s.when === undefined) {
      steps.push(i + 1);
      return;
    }
    const at = { step: i + 1, ...(s.label ? { label: s.label } : {}), when: s.when };
    try {
      const parsed = parseExpression(s.when);
      if (!parsed.ok) throw new Unevaluated('The condition cannot be read.');
      if (dayOf(ctx.day) == null) throw new Unevaluated(`${ctx.day} is not a calendar day.`);
      const ev = new Evaluator(def, ctx);
      const scope = ev.scope(type, fields);
      scope.names.set('corrects', !!corrects);
      scope.names.set('was', { t: 'record', type, fields: corrects ?? {} });
      const holds = truth(ev.eval(parsed.expr, scope), 'The condition of a step');
      conditions.push({ ...at, holds });
      if (holds) steps.push(i + 1);
    } catch (e) {
      if (!(e instanceof Unevaluated || e instanceof RangeError)) throw e;
      conditions.push({ ...at, holds: null, reason: e instanceof Unevaluated ? e.message : 'The condition is too deep to work out.' });
      steps.push(i + 1);
    }
  });
  if (steps.length === 0) {
    return { approval: approval.key, steps: approval.steps.map((_, i) => i + 1), conditions, every: true };
  }
  return { approval: approval.key, steps, conditions };
}

// --- references, matches and what is left ------------------------------
//
// What the ledger checks a claim against before it is taken in, and what it
// reads back from its current records: a reference must point at a record
// of its type that the ledger now stands by; a match must point at one side
// at least and may not settle more than a side's amount; and each side's
// amount less what its matches settle is what is left of it. Pure, over the
// lookup the rules read the ledger through (NormContext), so the page can
// show the same values the tools return.

/** What the ledger offers these functions: the standing record a reference
 *  points at, and the current records of a type. */
export type RecordLookup = Required<Pick<NormContext, 'record' | 'records'>> & Pick<NormContext, 'proposals'>;

/** An amount as records hold it: money with its currency, a quantity with
 *  its unit, or a plain number. */
export type AmountValue = { amount: string; currency: string } | { amount: string; unit: string } | { amount: string };

type SideName = 'commitment' | 'fact';

/** Why a claim cannot be taken in, for the ledger to say in its words. */
export type ClaimProblem =
  | { k: 'ref_missing'; field: string; id: string; want: string }
  | { k: 'ref_type'; field: string; id: string; want: string; got: string }
  | { k: 'match_empty'; match: string; fields: [string, string] }
  | { k: 'match_amount'; match: string; field: string }
  | { k: 'match_side_amount'; match: string; side: SideName; id: string; field: string }
  /** With `proposes`: `id` is a proposed correction of that side, waiting in its approval. */
  | { k: 'match_unit'; match: string; side: SideName; id: string; field: string; proposes?: string }
  | { k: 'match_over'; match: string; side: SideName; id: string; whole: AmountValue; matched: AmountValue; given: AmountValue; proposes?: string }
  | { k: 'side_amount'; match: string; side: SideName; id: string; field: string; matched: AmountValue }
  | { k: 'side_under'; match: string; side: SideName; id: string; field: string; whole: AmountValue | null; matched: AmountValue; given: AmountValue };

interface Amt { d: Dec; kind: 'money' | 'quantity' | 'number'; unit: string }

/** A field's value as an amount, or null when it holds none. */
function amountIn(f: FieldDef | undefined, raw: unknown): Amt | null {
  if (!f || raw === undefined || raw === null) return null;
  const obj = typeof raw === 'object' ? raw as Record<string, unknown> : null;
  const read = (x: unknown) => (typeof x === 'string' || typeof x === 'number' ? decOf(String(x)) : null);
  if (f.type === 'money') {
    const d = obj ? read(obj.amount) : null;
    return d && obj && typeof obj.currency === 'string' ? { d, kind: 'money', unit: obj.currency } : null;
  }
  if (f.type === 'quantity') {
    const d = read(obj ? obj.amount : raw);
    const unit = storedUnit(f, raw);
    return d && unit != null ? { d, kind: 'quantity', unit } : null;
  }
  if (f.type === 'number') {
    const d = read(raw);
    return d ? { d, kind: 'number', unit: '' } : null;
  }
  return null;
}

function amountValue(a: Amt): AmountValue {
  const amount = decText(a.d);
  return a.kind === 'money' ? { amount, currency: a.unit } : a.kind === 'quantity' ? { amount, unit: a.unit } : { amount };
}

const sameUnit = (a: Amt, b: Amt) => a.kind === b.kind && a.unit === b.unit;
const ZERO: Dec = { n: BIG.zero, s: 0 };
const given = (fields: Record<string, unknown>, key: string) => fields[key] !== undefined && fields[key] !== null && fields[key] !== '';

/** The type a match's side refers to. */
function sideType(def: FunctionDefinition, match: MatchDef, side: SideName): TypeDef | undefined {
  const ref = def.types.find((t) => t.key === match.type)?.fields.find((f) => f.key === match[side].field)?.ref;
  return ref ? def.types.find((t) => t.key === ref) : undefined;
}

/** Pure. Whether checking a claim of `typeKey` reads other records: its
 *  references, a match's sides and other matches, or a rule that reads
 *  them — so the ledger knows to read its rows. */
export function claimReadsRecords(def: FunctionDefinition, typeKey: string): boolean {
  const type = def.types.find((t) => t.key === typeKey);
  if (!type) return false;
  return type.fields.some((f) => f.type === 'ref') || def.matches.some((m) => m.type === typeKey) || rulesReadRecords(def, typeKey)
    || conditionsReadRecords(def, typeKey) || allocationsReadRecords(def, type);
}

/** Whether splitting a claim of `type` (allocate) reads other records: its
 *  lines' expression, or the rules and references of the lines' type. */
function allocationsReadRecords(def: FunctionDefinition, type: TypeDef): boolean {
  return def.allocations.some((a) => {
    if (a.from !== type.key) return false;
    const to = def.types.find((t) => t.key === a.to);
    const parsed = parseExpression(a.lines);
    return (parsed.ok && namesReadRecords(def, type, [...identNames(parsed.expr)], []))
      || (!!to && (to.fields.some((f) => f.type === 'ref' && f.key !== a.ref) || rulesReadRecords(def, to.key)));
  });
}

/** The allocations that split records of `typeKey`. */
export function allocationsOf(def: FunctionDefinition, typeKey: string): AllocationDef[] {
  return def.allocations.filter((a) => a.from === typeKey);
}

/** One allocation of one record: its lines as fields of the lines' type
 *  (without the reference to the record, which the ledger fills), each
 *  holding its part, and the rules its expression read on the record's day. */
export interface Allocated {
  key: string;
  to: string;
  ref?: string;
  rules: { rule: string; version: number }[];
  /** The rules holding a value that working out the lines read, with their
   *  versions on the day; absent when it read none. */
  read?: ReadRule[];
  lines: Record<string, unknown>[];
  /** The lines were given (a correction that splits it by hand), not worked out. */
  given?: true;
  /** The parts were worked out from the lines' shares. */
  shared?: true;
}

export type AllocationOutcome = { ok: true; allocated: Allocated } | { ok: false; key: string; reason: string };

/**
 * Pure. Splits a record of `a.from` (its fields as the rules filled them)
 * into the lines of `a.to`: the lines the allocation's expression gives on
 * `ctx.day`, or the lines `byHand` gives (stored fields of `a.to`). A line that
 * gives its part (`into`) keeps it; a line that gives only its share gets
 * the whole times the share, rounded half away from zero to the whole's own
 * decimal places, and the last such line what is left. Shares are given on
 * every line or none, and add up to exactly 1. The parts always add up to
 * the whole, in its currency or unit: anything else is refused with why.
 */
export function allocate(def: FunctionDefinition, a: AllocationDef, fields: Record<string, unknown>, ctx: NormContext, byHand?: readonly Record<string, unknown>[]): AllocationOutcome {
  const fail = (reason: string): AllocationOutcome => ({ ok: false, key: a.key, reason });
  const from = def.types.find((t) => t.key === a.from);
  const to = def.types.find((t) => t.key === a.to);
  const into = to?.fields.find((f) => f.key === a.into);
  const amountField = from?.fields.find((f) => f.key === a.amount);
  if (!from || !to || !into || !amountField) return fail('The allocation does not fit the definition.');
  const raw = fields[a.amount];
  const whole = amountIn(amountField, raw);
  if (!whole) return fail(`The record has no “${a.amount}” to split.`);
  // Rounded to the places the whole is written with (2412.37 → 2), not its tidied form.
  const written = raw && typeof raw === 'object' ? String((raw as Record<string, unknown>).amount ?? '') : String(raw ?? '');
  const places = a.places ?? Math.max((written.split('.')[1] ?? '').length, whole.d.s);
  const rules: Allocated['rules'] = [];
  const reads: Reads = new Map();
  let lines: Record<string, unknown>[];
  try {
    if (byHand) {
      lines = byHand.map((l) => ({ ...l }));
    } else {
      const parsed = parseExpression(a.lines);
      if (!parsed.ok) return fail('The expression of its lines cannot be read.');
      const names = identNames(parsed.expr);
      for (const queue = [...names]; queue.length; ) {
        const n = normOn(def, queue.pop()!, ctx.day);
        if (!n || rules.some((r) => r.rule === n.key)) continue;
        rules.push({ rule: n.key, version: n.version });
        if (n.value === undefined && n.expr !== undefined) {
          const inner = parseExpression(n.expr);
          if (inner.ok) queue.push(...identNames(inner.expr));
        }
      }
      const ev = new Evaluator(def, ctx, reads);
      const v = ev.eval(parsed.expr, ev.scope(from, fields));
      if (!isKind(v, 'list')) return fail(`Its lines are ${describe(v)}, not a list.`);
      lines = v.items.map((item, i) => {
        if (!isKind(item, 'map')) throw new Unevaluated(`Line ${i + 1} is ${describe(item)}, not a map.`);
        const out: Record<string, unknown> = {};
        for (const [k, value] of item.entries) {
          const f = to.fields.find((x) => x.key === k);
          if (!f || k === a.ref) throw new Unevaluated(`Line ${i + 1} gives “${k}”, which is not a field of ${to.key} it can give.`);
          out[k] = toField(f, value);
        }
        return out;
      });
    }
  } catch (e) {
    if (!(e instanceof Unevaluated || e instanceof RangeError)) throw e;
    return fail(e instanceof Unevaluated ? e.message : 'The expression is too deep to work out.');
  }
  if (!lines.length) return fail('It gives no lines.');
  if (a.ref) for (const l of lines) delete l[a.ref];
  const hasPart = (l: Record<string, unknown>) => given(l, a.into);
  const shareField = a.share ? to.fields.find((f) => f.key === a.share) : undefined;
  const shareOf = (l: Record<string, unknown>) => (shareField && given(l, shareField.key) ? decOf(String(l[shareField.key])) : null);
  const byShare = lines.filter((l) => !hasPart(l));
  if (byShare.length) {
    if (byShare.length !== lines.length) return fail(`Give every line its “${a.into}”, or none (each then gets its share of the whole).`);
    if (!shareField) return fail(`A line gives no “${a.into}”, and the allocation names no share field to work it out from.`);
    const shares = lines.map(shareOf);
    const missing = shares.findIndex((s) => !s);
    if (missing >= 0) return fail(`Line ${missing + 1} gives neither “${a.into}” nor “${shareField.key}”.`);
    const total = (shares as Dec[]).reduce(decAdd, ZERO);
    if (decCmp(total, { n: BIG.one, s: 0 }) !== 0) return fail(`The shares add up to ${decText(total)}, not 1.`);
    let left = whole.d;
    // Written with the places it was rounded to (915.00, not 915).
    const atPlaces = (d: Dec): string => {
      if (d.s > places || places < 0) return decText(d);
      const n = scaled(d, places);
      const digits = (n < BIG.zero ? -n : n).toString().padStart(places + 1, '0');
      return `${n < BIG.zero ? '-' : ''}${places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits}`;
    };
    lines.forEach((l, i) => {
      const d = i === lines.length - 1 ? left : decRound(decMul(whole.d, shares[i]!), places, 'round');
      left = decAdd(left, decNeg(d));
      l[a.into] = { ...amountValue({ ...whole, d }), amount: atPlaces(d) };
    });
  }
  let sum = ZERO;
  for (const [i, l] of lines.entries()) {
    const part = amountIn(into, l[a.into]);
    if (!part) return fail(`Line ${i + 1} has no amount in “${a.into}”.`);
    if (!sameUnit(part, whole)) return fail(`Line ${i + 1} is in ${part.unit || 'no unit'}, and the whole in ${whole.unit}.`);
    sum = decAdd(sum, part.d);
  }
  if (decCmp(sum, whole.d) !== 0) return fail(`The lines add up to ${decText(sum)}, not the whole ${decText(whole.d)}.`);
  return { ok: true, allocated: { key: a.key, to: a.to, ...(a.ref ? { ref: a.ref } : {}), rules, ...(reads.size ? { read: readList(reads) } : {}), lines,...(byHand ? { given: true as const } : {}), ...(byShare.length ? { shared: true as const } : {}) } };
}

/** Pure. Whether the lines an allocation kept add up to the record's whole
 *  amount, in its currency or unit: what reading them back checks, so lines
 *  written past the ledger's tools are not read as the record's. */
export function allocationAddsUp(def: FunctionDefinition, a: AllocationDef, fields: Record<string, unknown>, lines: readonly Record<string, unknown>[]): boolean {
  const amountField = def.types.find((t) => t.key === a.from)?.fields.find((f) => f.key === a.amount);
  const into = def.types.find((t) => t.key === a.to)?.fields.find((f) => f.key === a.into);
  const whole = amountIn(amountField, fields[a.amount]);
  if (!whole || !into || !lines.length) return false;
  let sum = ZERO;
  for (const l of lines) {
    const part = amountIn(into, l?.[a.into]);
    if (!part || !sameUnit(part, whole)) return false;
    sum = decAdd(sum, part.d);
  }
  return decCmp(sum, whole.d) === 0;
}

/** Pure. Each reference a claim gives that does not point at a record of
 *  its type the ledger now stands by: one reversed and not corrected, or
 *  never there, does not count. */
export function referenceProblems(def: FunctionDefinition, typeKey: string, fields: Record<string, unknown>, lookup: Pick<RecordLookup, 'record'>): ClaimProblem[] {
  const type = def.types.find((t) => t.key === typeKey);
  if (!type) return [];
  const out: ClaimProblem[] = [];
  for (const f of type.fields) {
    if (f.type !== 'ref' || !given(fields, f.key)) continue;
    const id = String(fields[f.key]);
    const want = f.ref ?? '';
    const target = lookup.record(id);
    if (!target) out.push({ k: 'ref_missing', field: f.key, id, want });
    else if (target.type !== want) out.push({ k: 'ref_type', field: f.key, id, want, got: target.type });
  }
  return out;
}

/** The standing id a match's side points at, or null. */
function sideOf(lookup: Pick<RecordLookup, 'record'>, fields: Record<string, unknown>, side: MatchSide): string | null {
  return given(fields, side.field) ? lookup.record(String(fields[side.field]))?.id ?? null : null;
}

/**
 * Pure. Why a claim of a match type cannot be taken in: it points at
 * neither side, its amount is not above zero, a side it points at has no
 * amount or one of another currency or unit, or what the side's other
 * current matches settle and this one would come to more than the side's
 * amount. The lookup is the ledger as the claim is about to see it, so a
 * correction's own original is not counted (the ledger's lookupAround).
 * References that point nowhere are referenceProblems'.
 */
export function matchProblems(def: FunctionDefinition, typeKey: string, fields: Record<string, unknown>, lookup: RecordLookup): ClaimProblem[] {
  const match = def.matches.find((m) => m.type === typeKey);
  const type = def.types.find((t) => t.key === typeKey);
  if (!match || !type) return [];
  if (!given(fields, match.commitment.field) && !given(fields, match.fact.field)) {
    return [{ k: 'match_empty', match: match.key, fields: [match.commitment.field, match.fact.field] }];
  }
  const amountField = type.fields.find((f) => f.key === match.amount);
  const amount = amountIn(amountField, fields[match.amount]);
  if (!amount || decCmp(amount.d, ZERO) <= 0) return [{ k: 'match_amount', match: match.key, field: match.amount }];
  const out: ClaimProblem[] = [];
  const others = lookup.records(typeKey);
  // A proposed correction waiting in its approval replaces its record once
  // confirmed, with no check then: a match must fit the side as it stands
  // and as each proposal of it would leave it, and counts each other match
  // at the most it would settle here, as it stands or as proposed.
  const pending = (id: string) => lookup.proposals?.(id) ?? [];
  for (const sideName of ['commitment', 'fact'] as const) {
    const side = match[sideName];
    const id = sideOf(lookup, fields, side);
    if (!id) continue;
    const target = lookup.record(id)!;
    const wholeField = def.types.find((t) => t.key === target.type)?.fields.find((f) => f.key === side.amount);
    const whole = amountIn(wholeField, target.fields[side.amount]);
    if (!whole) { out.push({ k: 'match_side_amount', match: match.key, side: sideName, id, field: side.amount }); continue; }
    const versions = [
      { id, whole, proposes: undefined as string | undefined },
      ...pending(id).flatMap((p) => {
        const w = amountIn(wholeField, p.fields[side.amount]);
        return w ? [{ id: p.id, whole: w, proposes: id }] : [];
      }),
    ];
    for (const v of versions) {
      const at = { match: match.key, side: sideName, id: v.id, ...(v.proposes ? { proposes: v.proposes } : {}) };
      if (!sameUnit(v.whole, amount)) { out.push({ k: 'match_unit', ...at, field: side.amount }); continue; }
      let matched = ZERO;
      for (const o of others) {
        let most: Dec | null = null;
        for (const x of [o, ...pending(o.id)]) {
          if (sideOf(lookup, x.fields, side) !== id) continue;
          const a = amountIn(amountField, x.fields[match.amount]);
          if (a && sameUnit(a, v.whole) && (most === null || decCmp(a.d, most) > 0)) most = a.d;
        }
        if (most !== null) matched = decAdd(matched, most);
      }
      if (decCmp(decAdd(matched, amount.d), v.whole.d) > 0) {
        out.push({ k: 'match_over', ...at, whole: amountValue(v.whole), matched: amountValue({ ...v.whole, d: matched }), given: amountValue(amount) });
      }
    }
  }
  return out;
}

/** Pure. Whether records of `typeKey` are a side some match settles. */
export function isMatchSide(def: FunctionDefinition, typeKey: string): boolean {
  return def.matches.some((m) => sideType(def, m, 'commitment')?.key === typeKey || sideType(def, m, 'fact')?.key === typeKey);
}

/**
 * Pure. Why a claim restating a record that is a side of a match (a
 * correction, a draft restated) cannot be taken in: the current matches
 * settle the record it restates (`restates`, followed to the record the
 * ledger stands by), and the claim's amount for that side is missing, of
 * another currency or unit, or below what they settle. The lookup is the
 * ledger as the claim is about to see it; the matches still point at the
 * record being restated, and will point at the claim once it is in.
 */
export function sideProblems(def: FunctionDefinition, typeKey: string, fields: Record<string, unknown>, lookup: RecordLookup, restates: string): ClaimProblem[] {
  const standing = lookup.record(restates);
  if (!standing) return [];
  const out: ClaimProblem[] = [];
  for (const match of def.matches) {
    const amountField = def.types.find((t) => t.key === match.type)?.fields.find((f) => f.key === match.amount);
    for (const sideName of ['commitment', 'fact'] as const) {
      if (sideType(def, match, sideName)?.key !== typeKey) continue;
      const side = match[sideName];
      const wholeField = def.types.find((t) => t.key === typeKey)?.fields.find((f) => f.key === side.amount);
      // Each match at the most it settles here, as it stands or as a
      // proposed correction of it waiting in its approval would leave it.
      const settled: Amt[] = [];
      for (const o of lookup.records(match.type)) {
        const most: Amt[] = [];
        for (const x of [o, ...(lookup.proposals?.(o.id) ?? [])]) {
          if (sideOf(lookup, x.fields, side) !== standing.id) continue;
          const a = amountIn(amountField, x.fields[match.amount]);
          if (!a) continue;
          const i = most.findIndex((m) => sameUnit(m, a));
          if (i < 0) most.push(a);
          else if (decCmp(a.d, most[i].d) > 0) most[i] = a;
        }
        settled.push(...most);
      }
      if (!settled.length) continue;
      const amount = amountIn(wholeField, fields[side.amount]);
      const before = amountIn(wholeField, standing.fields[side.amount]);
      // What the matches settle in the claim's unit (or, without an amount,
      // in the first match's), and whether any settles in another.
      const unit = amount ?? settled[0];
      const matched = settled.filter((a) => sameUnit(a, unit)).reduce((s, a) => decAdd(s, a.d), ZERO);
      const matchedValue = amountValue({ ...unit, d: matched });
      if (!amount) { out.push({ k: 'side_amount', match: match.key, side: sideName, id: standing.id, field: side.amount, matched: matchedValue }); continue; }
      if (settled.some((a) => !sameUnit(a, amount))) { out.push({ k: 'match_unit', match: match.key, side: sideName, id: standing.id, field: side.amount }); continue; }
      if (decCmp(matched, amount.d) > 0) {
        out.push({
          k: 'side_under', match: match.key, side: sideName, id: standing.id, field: side.amount,
          whole: before && sameUnit(before, amount) ? amountValue(before) : null, matched: matchedValue, given: amountValue(amount),
        });
      }
    }
  }
  return out;
}

/** One record of a side with its whole amount, what its matches settle and
 *  what is left of it. */
export interface SideStanding {
  id: string;
  fields: Record<string, unknown>;
  /** Null when the record holds no amount in its field. */
  whole: AmountValue | null;
  matched: AmountValue | null;
  left: AmountValue | null;
  /** The current matches that settle it. */
  matches: string[];
}

export interface MatchProjection {
  match: string;
  label?: string;
  type: string;
  /** The current records of the expected side, in ledger order. */
  commitments: SideStanding[];
  facts: SideStanding[];
  /** What is left over all records of each side, one amount per currency or unit. */
  left: { commitments: AmountValue[]; facts: AmountValue[] };
  /** Current matches that settle nothing: a side they point at no longer
   *  stands (reversed without a correction), or they hold no amount. */
  unresolved: string[];
}

function sumsOf(items: Amt[]): AmountValue[] {
  const by = new Map<string, Amt>();
  for (const a of items) {
    const k = `${a.kind}\u0000${a.unit}`;
    const had = by.get(k);
    by.set(k, had ? { ...had, d: decAdd(had.d, a.d) } : a);
  }
  return [...by.values()].map(amountValue);
}

/** projectMatches with what is left of each record kept as an amount. */
function standings(def: FunctionDefinition, lookup: RecordLookup, match: MatchDef) {
  const type = def.types.find((t) => t.key === match.type);
  const amountField = type?.fields.find((f) => f.key === match.amount);
  const per = { commitment: new Map<string, { sum: Dec; unit: Amt; ids: string[] }>(), fact: new Map<string, { sum: Dec; unit: Amt; ids: string[] }>() };
  const unresolved: string[] = [];
  for (const m of type ? lookup.records(type.key) : []) {
    const a = amountIn(amountField, m.fields[match.amount]);
    const ids = { commitment: sideOf(lookup, m.fields, match.commitment), fact: sideOf(lookup, m.fields, match.fact) };
    const gone = (['commitment', 'fact'] as const).some((s) => given(m.fields, match[s].field) && !ids[s]);
    if (gone || !a) { unresolved.push(m.id); continue; }
    for (const s of ['commitment', 'fact'] as const) {
      const id = ids[s];
      if (!id) continue;
      const cur = per[s].get(id);
      if (cur && !sameUnit(cur.unit, a)) continue;
      per[s].set(id, { sum: decAdd(cur?.sum ?? ZERO, a.d), unit: a, ids: [...(cur?.ids ?? []), m.id] });
    }
  }
  const side = (s: SideName) => {
    const t = sideType(def, match, s);
    const wholeField = t?.fields.find((f) => f.key === match[s].amount);
    return (t ? lookup.records(t.key) : []).map((r) => {
      const whole = amountIn(wholeField, r.fields[match[s].amount]);
      const got = per[s].get(r.id);
      const matched = whole ? { ...whole, d: got && sameUnit(got.unit, whole) ? got.sum : ZERO } : got ? { ...got.unit, d: got.sum } : null;
      const left = whole && matched ? { ...whole, d: decAdd(whole.d, decNeg(matched.d)) } : null;
      return { id: r.id, fields: r.fields, whole, matched, left, matches: got?.ids ?? [] };
    });
  };
  return { commitments: side('commitment'), facts: side('fact'), unresolved };
}

/**
 * Pure. For each match the definition declares (or only the one named),
 * every current record of each side with what is left of it: its amount
 * less what the current matches pointing at it settle. A match counts only
 * while every side it points at stands; one whose side was reversed is
 * listed as unresolved.
 */
export function projectMatches(def: FunctionDefinition, lookup: RecordLookup, only?: string): MatchProjection[] {
  const shown = (a: Amt | null) => (a ? amountValue(a) : null);
  return def.matches.filter((m) => only === undefined || m.key === only).map((match) => {
    const s = standings(def, lookup, match);
    const out = (rows: typeof s.commitments): SideStanding[] => rows.map((r) => ({
      id: r.id, fields: r.fields, whole: shown(r.whole), matched: shown(r.matched), left: shown(r.left), matches: r.matches,
    }));
    const lefts = (rows: typeof s.commitments) => sumsOf(rows.map((r) => r.left).filter((a): a is Amt => !!a));
    return optional({
      match: match.key, label: match.label, type: match.type, commitments: out(s.commitments), facts: out(s.facts),
      left: { commitments: lefts(s.commitments), facts: lefts(s.facts) }, unresolved: s.unresolved,
    });
  });
}

/** One group of a total: the values it is grouped by, how many records,
 *  and the sum, one amount per currency or unit. */
export interface TotalGroup { by: Record<string, unknown>; count: number; sum: AmountValue[] }

/**
 * Pure. The current records of `type`, grouped by `by` and summed over
 * `sum`. `sum` is a money, quantity or number field of the type, or
 * `$left`: what is left of each record as a side of a match. Each of `by`
 * is a field; a reference may go on to a field of the record it points at
 * (`client.name`), and a date or datetime may end in `.year` or `.month`
 * (`issued_on.year` → `2026`, `.month` → `2026-11`). A reference groups by
 * the standing record's id, or by what it holds when it points at none.
 * Throws, in English, on a name that is not
 * there.
 */
export function totalsOf(def: FunctionDefinition, lookup: RecordLookup, opts: { type: string; sum: string; by?: string[] }): TotalGroup[] {
  const type = def.types.find((t) => t.key === opts.type);
  if (!type) throw new Error(`“${opts.type}” is not a type.`);
  let leftOf: Map<string, Amt | null> | null = null;
  let sumField: FieldDef | undefined;
  if (opts.sum === '$left') {
    leftOf = new Map();
    for (const match of def.matches) {
      const s = standings(def, lookup, match);
      if (sideType(def, match, 'commitment')?.key === type.key) for (const r of s.commitments) leftOf.set(r.id, r.left);
      if (sideType(def, match, 'fact')?.key === type.key) for (const r of s.facts) leftOf.set(r.id, r.left);
    }
    if (!def.matches.some((m) => sideType(def, m, 'commitment')?.key === type.key || sideType(def, m, 'fact')?.key === type.key)) {
      throw new Error(`${type.key} is no side of a match, so nothing is left of it.`);
    }
  } else {
    sumField = type.fields.find((f) => f.key === opts.sum);
    if (!sumField || !['money', 'quantity', 'number'].includes(sumField.type)) throw new Error(`“${opts.sum}” is not a money, quantity or number field of ${type.key}.`);
  }
  const paths = (opts.by ?? []).map((path) => {
    const parts = path.split('.');
    let t: TypeDef | undefined = type;
    const steps: { field: FieldDef; part?: 'year' | 'month' }[] = [];
    for (let i = 0; i < parts.length; i++) {
      const f: FieldDef | undefined = t?.fields.find((x) => x.key === parts[i]);
      if (!f) throw new Error(`“${path}” is not a field of ${opts.type}.`);
      const next = parts[i + 1];
      if ((f.type === 'date' || f.type === 'datetime') && (next === 'year' || next === 'month') && i + 2 === parts.length) {
        steps.push({ field: f, part: next });
        break;
      }
      if (next !== undefined && f.type !== 'ref') throw new Error(`“${path}” goes on past ${f.key}, which is not a reference.`);
      steps.push({ field: f });
      t = f.type === 'ref' ? def.types.find((x) => x.key === f.ref) : undefined;
    }
    return { path, steps };
  });
  const groups = new Map<string, { by: Record<string, unknown>; count: number; amounts: Amt[] }>();
  for (const r of lookup.records(type.key)) {
    const by: Record<string, unknown> = {};
    for (const { path, steps } of paths) {
      let fields: Record<string, unknown> | null = r.fields;
      let value: unknown = null;
      for (const { field, part } of steps) {
        const raw: unknown = fields?.[field.key];
        if (raw === undefined || raw === null || raw === '') { value = null; break; }
        if (part) { value = String(raw).slice(0, part === 'year' ? 4 : 7); break; }
        if (field.type !== 'ref') { value = raw; continue; }
        const target = lookup.record(String(raw));
        // A reference the ledger cannot follow (a name kept from before
        // references were checked) groups by what it says, not with every
        // other such record under null.
        value = target ? target.id : raw;
        fields = target?.fields ?? null;
        if (!target) break;
      }
      by[path] = value;
    }
    const key = JSON.stringify(paths.map((p) => by[p.path]));
    const g = groups.get(key) ?? { by, count: 0, amounts: [] };
    g.count++;
    const a = leftOf ? leftOf.get(r.id) ?? null : amountIn(sumField, r.fields[opts.sum]);
    if (a) g.amounts.push(a);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ by: g.by, count: g.count, sum: sumsOf(g.amounts) }));
}

// --- views ------------------------------------------------------------------
//
// What a view (ViewDef) lists for a day: each current record of its type the
// condition holds for, with each column worked out, read from the records as
// the ledger hands them over (the ledger works out each record's rules again
// against itself as it stands before it does: sustainmentLedger.ts).

/** A record a view reads: its fields and its stage. */
export interface ViewRecord { id: string; fields: Record<string, unknown>; stage: string }

/** One record a view lists. */
export interface ViewRow {
  id: string;
  stage: string;
  /** Column → its value as records hold values (money with its currency,
   *  a number as a decimal string, a day as yyyy-MM-dd); null when it could
   *  not be worked out. */
  columns: Record<string, unknown>;
  /** The columns as a closing keeps them (ViewOptions.kept); a column that
   *  could not be worked out is left out. */
  kept?: Record<string, unknown>;
  /** Column → why it could not be worked out. */
  unevaluated?: Record<string, string>;
}

export interface ViewResult {
  view: string;
  label?: string;
  type: string;
  /** The day the view is read for: `as_of` in its expressions, and the day
   *  whose versions of the rules it names are used. */
  day: string;
  /** The values it was read with (ViewDef.params); absent when it takes none. */
  params?: Record<string, string>;
  rows: ViewRow[];
  /** Column → the sum of its amounts over the rows, one per currency or
   *  unit; only columns that hold amounts or numbers. */
  sums: Record<string, AmountValue[]>;
  /** Records whose condition could not be worked out, and why: neither
   *  listed nor dropped without a word. */
  undecided: { id: string; reason: string }[];
  /** The rules holding a value its expressions read, with their versions on
   *  `day`; absent when they read none. A view is not kept, so this is what
   *  it was worked out from on the day it is read for. */
  read?: ReadRule[];
}

/** A value as records hold it, or why a column cannot hold it. */
function viewValue(v: Val): unknown {
  if (v === null || typeof v !== 'object') return v;
  switch (v.t) {
    case 'num': return decText(v.d);
    case 'money': return { amount: decText(v.d), currency: v.currency };
    case 'qty': return { amount: decText(v.d), unit: v.unit };
    case 'list': return v.items.map(viewValue);
    case 'map': return Object.fromEntries([...v.entries].map(([k, x]) => [k, viewValue(x)]));
    case 'record': return v.id ?? null;
    case 'collection': throw new Unevaluated(`A column cannot hold all the records of ${v.type.key}; sum, count or filter them.`);
  }
}

/**
 * Pure. The rows of view `key` for `ctx.day`: each of `records` (the current
 * records of the view's type) its condition holds for, in the view's order
 * (ViewDef.order; rows it cannot tell apart, and every row without one, in
 * the order given),
 * with each column worked out as a rule on the type is — references and
 * whole types read through `ctx` — plus `as_of` (ctx.day) and `stage`. A
 * column that cannot be worked out is null with the reason; a record whose
 * condition cannot be is listed under `undecided`. Throws, in English, on a
 * view or type that is not there.
 */
/** A value as a closing keeps it: as a view's column holds it, except that
 *  a plain number is `{ amount }` (as a rule's value is), so it reads back
 *  as a number and not as text. */
function keptValue(v: Val): unknown {
  if (v !== null && typeof v === 'object') {
    if (v.t === 'num') return { amount: decText(v.d) };
    if (v.t === 'list') return v.items.map(keptValue);
    if (v.t === 'map') return Object.fromEntries([...v.entries].map(([k, x]) => [k, keptValue(x)]));
  }
  return viewValue(v);
}

/** A kept value (keptValue) as the evaluation holds it. */
function fromKept(raw: unknown): Val {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' || typeof raw === 'boolean') return raw;
  if (Array.isArray(raw)) return { t: 'list', items: raw.map(fromKept) };
  if (typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const keys = Object.keys(o);
    if (typeof o.amount === 'string' && keys.length <= 2 && (keys.length === 1 || typeof o.currency === 'string' || typeof o.unit === 'string')) {
      return decOf(o.amount) ? fromNormValue(o as unknown as NormValue) : null;
    }
    return { t: 'map', entries: new Map(keys.map((k) => [k, fromKept(o[k])])) };
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = decOf(String(raw));
    if (d) return num(d);
  }
  return null;
}

/** Pure. A kept row (column → kept value) back as a view's row holds it. */
export function keptToView(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => {
    try {
      return [k, viewValue(fromKept(v))];
    } catch {
      return [k, null];
    }
  }));
}

/**
 * Pure. Why view `view` cannot be read with `given` (parameter → value), in
 * English, or null when it can: a parameter it has no value for, a value
 * for one it does not take, a value that is not text, a day that is not
 * yyyy-MM-dd, a number that is not a decimal.
 */
export function viewParamProblem(view: ViewDef, given: Readonly<Record<string, unknown>> = {}): string | null {
  const params = view.params ?? [];
  for (const name of Object.keys(given)) {
    if (!params.some((p) => p.key === name)) {
      return params.length ? `View “${view.key}” has no parameter “${name}”; its parameters are ${params.map((p) => p.key).join(', ')}.` : `View “${view.key}” takes no parameters, so “${name}” cannot be given.`;
    }
  }
  const missing = params.filter((p) => !Object.hasOwn(given, p.key));
  if (missing.length) return `View “${view.key}” is read with ${missing.map((p) => (p.label ? `${p.key} (${p.label})` : p.key)).join(', ')}; give ${missing.length > 1 ? 'them' : 'it'} a value.`;
  for (const p of params) {
    const v = given[p.key];
    if (typeof v !== 'string' || !v.trim()) return `Parameter “${p.key}” of view “${view.key}” needs a value as text.`;
    if (p.type === 'day' && dayOf(v.trim()) == null) return `Parameter “${p.key}” of view “${view.key}” is a day; ${v} is not yyyy-MM-dd.`;
    if (p.type === 'number' && !decOf(v.trim())) return `Parameter “${p.key}” of view “${view.key}” is a number; ${v} is not one.`;
  }
  return null;
}

/** The parameters of `view` as names its expressions read. Throws, in English, as viewParamProblem says. */
function paramNames(view: ViewDef, given: Readonly<Record<string, unknown>> | undefined): Map<string, Val> {
  const problem = viewParamProblem(view, given);
  if (problem) throw new Error(problem);
  return new Map((view.params ?? []).map((p): [string, Val] => {
    const v = String(given![p.key]).trim();
    return [p.key, p.type === 'number' ? num(decOf(v)!) : v];
  }));
}

/** What viewRows may be given besides the records. */
export interface ViewOptions {
  /** A value for each of the view's parameters (ViewDef.params). */
  params?: Readonly<Record<string, unknown>>;
  /** Columns in the form a closing keeps (keptValue), in `kept` of each row. */
  kept?: boolean;
  /** For a record: its row as the last closed period kept it and as that
   *  period counts now, each column → kept value; `closed` and
   *  `closed_now` in the expressions. */
  closed?: (id: string) => { closed: Record<string, unknown>; now: Record<string, unknown> } | null;
}

export function viewRows(def: FunctionDefinition, key: string, records: readonly ViewRecord[], ctx: NormContext, opts: ViewOptions = {}): ViewResult {
  const view = def.views.find((v) => v.key === key);
  if (!view) throw new Error(`“${key}” is not a view.`);
  const type = def.types.find((t) => t.key === view.type);
  if (!type) throw new Error(`View “${key}” reads “${view.type}”, which is not a type.`);
  if (dayOf(ctx.day) == null) throw new Error(`${ctx.day} is not a calendar day (yyyy-MM-dd).`);
  const named = paramNames(view, opts.params);
  const read = (src: string) => {
    const p = parseExpression(src);
    if (!p.ok) throw new Unevaluated('The expression cannot be read.');
    return p.expr;
  };
  const reason = (e: unknown): string => {
    if (e instanceof Unevaluated) return e.message;
    if (e instanceof RangeError) return 'The expression is too deep to work out.';
    throw e;
  };
  const rows: ViewRow[] = [];
  const undecided: { id: string; reason: string }[] = [];
  const amounts = new Map<string, Amt[]>();
  // Each row's values of the order's columns, as worked out.
  const orderKeys: Val[][] = [];
  const reads: Reads = new Map();
  for (const r of records) {
    const ev = new Evaluator(def, ctx, reads);
    const scope = ev.scope(type, r.fields);
    scope.names.set('as_of', ctx.day);
    scope.names.set('stage', r.stage);
    const kept = opts.closed?.(r.id);
    const asMap = (row: Record<string, unknown> | undefined): Val => ({ t: 'map', entries: new Map(Object.entries(row ?? {}).map(([k, v]) => [k, fromKept(v)])) });
    scope.names.set('closed', asMap(kept?.closed));
    scope.names.set('closed_now', asMap(kept?.now));
    for (const [name, v] of named) scope.names.set(name, v);
    if (view.where !== undefined) {
      try {
        if (!truth(ev.eval(read(view.where), scope), 'The condition of a view')) continue;
      } catch (e) {
        undecided.push({ id: r.id, reason: reason(e) });
        continue;
      }
    }
    const columns: Record<string, unknown> = {};
    const keptColumns: Record<string, unknown> = {};
    const unevaluated: Record<string, string> = {};
    const values = new Map<string, Val>();
    for (const [name, src] of Object.entries(view.columns)) {
      try {
        const v = ev.eval(read(src), scope);
        columns[name] = viewValue(v);
        values.set(name, v);
        if (opts.kept) keptColumns[name] = keptValue(v);
        if (isNumeric(v)) {
          const kind = v.t === 'money' ? 'money' : v.t === 'qty' ? 'quantity' : 'number';
          const unit = v.t === 'money' ? v.currency : v.t === 'qty' ? v.unit : '';
          amounts.set(name, [...(amounts.get(name) ?? []), { d: v.d, kind, unit }]);
        }
      } catch (e) {
        columns[name] = null;
        unevaluated[name] = reason(e);
      }
    }
    rows.push({
      id: r.id, stage: r.stage, columns, ...(opts.kept ? { kept: keptColumns } : {}),
      ...(Object.keys(unevaluated).length ? { unevaluated } : {}),
    });
    orderKeys.push((view.order ?? []).map((o) => values.get(o.column) ?? null));
  }
  const order = view.order ?? [];
  const ordered = order.length
    ? rows.map((row, i) => ({ row, i })).sort((a, b) => {
      for (let k = 0; k < order.length; k++) {
        const c = orderCompare(orderKeys[a.i]![k]!, orderKeys[b.i]![k]!, order[k]!.desc === true);
        if (c) return c;
      }
      return a.i - b.i;
    }).map(({ row }) => row)
    : rows;
  const sums = Object.fromEntries([...amounts].map(([name, list]) => [name, sumsOf(list)]));
  return optional({
    view: view.key, label: view.label, type: type.key, day: ctx.day,
    params: named.size ? Object.fromEntries((view.params ?? []).map((p) => [p.key, String(opts.params![p.key]).trim()])) : undefined,
    rows: ordered, sums, undecided, read: reads.size ? readList(reads) : undefined,
  });
}

/** Where a value falls in a view's order (ViewOrder): true and false, then
 *  numbers and amounts, then text (days as yyyy-MM-dd order as days), then
 *  anything else; nothing comes last whichever way the order runs. */
function orderRank(v: Val): number {
  if (v === null) return 9;
  if (typeof v === 'boolean') return 0;
  if (typeof v === 'string' || v.t === 'record') return 2;
  if (v.t === 'num' || v.t === 'money' || v.t === 'qty') return 1;
  return 3;
}

/** Pure. Two values of a view's order column: -1, 0 or 1, as listed. */
function orderCompare(a: Val, b: Val, desc: boolean): number {
  const ra = orderRank(a), rb = orderRank(b);
  if (ra === 9 || rb === 9) return ra === rb ? 0 : ra === 9 ? 1 : -1;
  const turn = (c: number) => (desc ? -c : c);
  if (ra !== rb) return turn(ra < rb ? -1 : 1);
  const textOf = (v: Val): string => (typeof v === 'string' ? v : v !== null && typeof v === 'object' && v.t === 'record' ? v.id ?? '' : JSON.stringify(viewValueOrNull(v)));
  if (ra === 0) return turn(a === b ? 0 : a ? 1 : -1);
  if (ra === 1) {
    const x = a as Extract<Val, { d: Dec }>, y = b as Extract<Val, { d: Dec }>;
    const unit = (v: typeof x) => (v.t === 'money' ? v.currency : v.t === 'qty' ? v.unit : '');
    // Amounts of different currencies or units are not one scale: each
    // currency or unit together, in the order of its code.
    if (unit(x) !== unit(y)) return turn(unit(x) < unit(y) ? -1 : 1);
    return turn(decCmp(x.d, y.d));
  }
  const s = textOf(a), t = textOf(b);
  return turn(s < t ? -1 : s > t ? 1 : 0);
}

/** A value as a view's column holds it, or null where it cannot hold one. */
function viewValueOrNull(v: Val): unknown {
  try {
    return viewValue(v);
  } catch {
    return null;
  }
}

// --- export -----------------------------------------------------------------

/** A kept value (keptValue) as an amount: money, a quantity or a plain number. */
function keptAmount(raw: unknown): Amt | null {
  const o = record(raw);
  if (!o || typeof o.amount !== 'string') return null;
  const keys = Object.keys(o);
  if (keys.length > 2 || (keys.length === 2 && typeof o.currency !== 'string' && typeof o.unit !== 'string')) return null;
  const d = decOf(o.amount);
  if (!d) return null;
  return typeof o.currency === 'string' ? { d, kind: 'money', unit: o.currency }
    : typeof o.unit === 'string' ? { d, kind: 'quantity', unit: o.unit } : { d, kind: 'number', unit: '' };
}

/** A number with exactly `places` decimals, rounded half away from zero; as it is without places. */
function placed(d: Dec, places: number | undefined): string {
  if (places === undefined) return decText(d);
  const r = decRound(d, places, 'round');
  return decText({ n: r.n * pow10(places - r.s), s: places });
}

const csvField = (value: string): string => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/**
 * Pure. View `key` as its export (ViewDef.export) writes it: a CSV (RFC
 * 4180, CRLF) with the top rows (ViewExport.before) first when the export
 * asks for them, the export's names as the header, one line per row in
 * the order given, then the total and the last rows (ViewExport.after)
 * when the export asks for them. `rows` are the view's columns in kept form
 * (viewRows with `kept`, or the rows a closing kept); `day` is the day the
 * view is read for, `as_of` and the rules' versions in the top and last
 * rows; `opts.params` the values of the view's parameters, and `opts.ctx`
 * the ledger the top rows read the records of.
 * Amounts are written as numbers without their currency or unit, to the
 * export's places; days as yyyy-MM-dd; nothing as an empty field. Throws, in
 * English, on a view without an export, a row missing a column it writes, a
 * total over more than one currency or unit, and a last row without a day or
 * with a value that cannot be worked out or written in one field.
 */
export function viewCsv(
  def: FunctionDefinition, key: string, rows: readonly Record<string, unknown>[], day?: string,
  opts: {
    /** A value for each of the view's parameters (ViewDef.params). */
    params?: Readonly<Record<string, unknown>>;
    /** The ledger the top rows (ViewExport.before) read the records of. */
    ctx?: Omit<NormContext, 'day'>;
  } = {},
): string {
  const view = def.views.find((v) => v.key === key);
  if (!view) throw new Error(`“${key}” is not a view.`);
  const out = view.export;
  if (!out) throw new Error(`View “${key}” has no export.`);
  const named = paramNames(view, opts.params);
  const cell = (raw: unknown): string => {
    if (raw === null || raw === undefined) return '';
    if (typeof raw === 'string') return raw;
    if (typeof raw === 'boolean') return String(raw);
    const a = keptAmount(raw);
    if (a) return placed(a.d, out.places);
    return JSON.stringify(keptToView({ v: raw }).v);
  };
  // A top or last row: its label in its column, each value worked out with
  // `names` (as_of, the parameters, and the rows for a last row) besides the
  // rules; a value that cannot be worked out or written in one field throws.
  const written = (row: ExportRow, w: 'top' | 'last', ev: Evaluator, names: Map<string, Val>): string[] => out.columns.map((c) => {
    if (c.column === row.column) return row.label;
    const src = row.values[c.column];
    if (src === undefined) return '';
    const scope = ev.scope(null, {});
    for (const [name, v] of names) scope.names.set(name, v);
    let v: Val;
    try {
      const parsed = parseExpression(src);
      if (!parsed.ok) throw new Unevaluated('The expression cannot be read.');
      v = ev.eval(parsed.expr, scope);
    } catch (e) {
      const why = e instanceof Unevaluated ? e.message : e instanceof RangeError ? 'The expression is too deep to work out.' : null;
      if (why === null) throw e;
      throw new Error(`The value of “${c.column}” in ${w} row “${row.label}” of view “${key}” cannot be worked out: ${why}`);
    }
    if (v !== null && typeof v === 'object' && v.t !== 'num' && v.t !== 'money' && v.t !== 'qty') {
      throw new Error(`The value of “${c.column}” in ${w} row “${row.label}” of view “${key}” is ${describe(v)}; give it a number, an amount, a day or text.`);
    }
    return cell(keptValue(v));
  });
  const lines: string[][] = [];
  if (out.before?.length) {
    if (day === undefined || dayOf(day) == null) throw new Error(`The top rows of view “${key}” need the day it is read for (yyyy-MM-dd).`);
    const ev = new Evaluator(def, { ...opts.ctx, day });
    const names = new Map<string, Val>([['as_of', day], ...named]);
    for (const row of out.before) lines.push(written(row, 'top', ev, names));
  }
  lines.push(out.columns.map((c) => c.name ?? c.column));
  rows.forEach((row, i) => {
    lines.push(out.columns.map((c) => {
      if (!Object.hasOwn(row, c.column)) throw new Error(`Row ${i + 1} of view “${key}” has no value for “${c.column}”.`);
      return cell(row[c.column]);
    }));
  });
  const total = out.total;
  if (total) {
    lines.push(out.columns.map((c) => {
      if (c.column === total.column) return total.label;
      const amounts = rows.map((r) => r[c.column]).filter((v) => v !== null && v !== undefined).map(keptAmount);
      if (amounts.length === 0 || amounts.some((a) => !a)) return '';
      const first = amounts[0]!;
      if (amounts.some((a) => !sameUnit(a!, first))) throw new Error(`Column “${c.column}” of view “${key}” holds more than one currency or unit, so its total cannot be written.`);
      // The sum of the values as written, so the lines add up to the total.
      const written = (d: Dec) => (out.places === undefined ? d : decRound(d, out.places, 'round'));
      return placed(amounts.reduce((sum, a) => decAdd(sum, written(a!.d)), { n: BIG.zero, s: 0 } as Dec), out.places);
    }));
  }
  if (out.after?.length) {
    if (day === undefined || dayOf(day) == null) throw new Error(`The last rows of view “${key}” need the day it is read for (yyyy-MM-dd).`);
    // Each row a map of every column of the view, as worked out (not as
    // written). A column the last rows read that a row could not work out
    // is not taken for nothing: the export is not written with a gap in it.
    const names = Object.keys(view.columns);
    const read = exportRowColumns(def, key);
    const list: Val = {
      t: 'list',
      items: rows.map((r, i): Val => ({
        t: 'map',
        entries: new Map(names.map((n) => {
          if (read.has(n) && !Object.hasOwn(r, n)) throw new Error(`Row ${i + 1} of view “${key}” has no value for “${n}”, which its last rows read.`);
          return [n, fromKept(r[n])];
        })),
      })),
    };
    // The rows only, not the records of a type (the check refuses them).
    const ev = new Evaluator(def, { day });
    const given = new Map<string, Val>([['rows', list], ['as_of', day], ...named]);
    for (const row of out.after) lines.push(written(row, 'last', ev, given));
  }
  return lines.map((l) => l.map(csvField).join(',')).join('\r\n') + '\r\n';
}
