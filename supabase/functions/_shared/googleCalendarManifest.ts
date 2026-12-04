// The Google Calendar connection's manifest: the reads (list and get
// events) and the writes (create, update, delete) declared directly in
// the engine's manifest grammar, the way gmailManifest.ts declares
// Gmail's commands — no translation from another toolset this time:
// the Calendar API's resources are the shape the manifest maps
// natively (a path parameter per resource, the event's own fields as
// the body), so what is written here is simply the API read carefully.
//
// The manifest ships bundled with the first-party `google-calendar`
// preset: a row created from the preset carries it from birth (the web
// twin below is what the browser writes), for the same reason Gmail's
// does — the routes to a manifest a drafter writes do not exist for an
// OAuth service, and a draft may never name the writes' verification
// this one declares. The connection's gates are the Google ones: the
// owner's sign-in is the consent, asking for the calendar.events scope
// alone, and the connection test proves the credential at the profile's
// account check (googleOAuth.ts GOOGLE_CALENDAR_PROFILE), which reads
// the primary calendar — an unauthenticated call cannot pass it.
//
// The read command names its event identifier `id`, the field the
// Calendar API itself returns for an event, so a write's verify
// read-back is addressed by the id the write's own result reported
// (verifyReads.ts builds the read's input from the write's input overlaid
// with its result's state, under the fields' own names).
//
// THE TWIN: web/src/AIP/connectors/googleCalendarManifest.ts holds the
// same content for the browser, which cannot import this module. The
// two are written identically and tests/googleCalendarManifest.test.ts
// pins them equal — canonical JSON, and the structure / permission
// hashes a review would compare — so the manifest the preset bundles
// is the manifest this side declares, byte for byte in every way that
// binds.

/** The Google Calendar manifest, as stored on a google-calendar
 *  integration row: the read pair and the three event writes. */
export const GOOGLE_CALENDAR_MANIFEST: Record<string, unknown> = {
  version: 1,
  defaults: { read: "allow", write: "ask" },
  commands: [
    {
      name: "calendar_list_events",
      action: "calendar_list_events",
      effect: "read",
      permission: "allow",
      description: "List events on one calendar of the connected Google account, soonest first within the window asked for. calendarId is \"primary\" for the account's main calendar. timeMin and timeMax bound the window as RFC 3339 timestamps (e.g. 2026-12-04T00:00:00+09:00); with no window the service returns its own upcoming page. Recurring events come back as their series unless singleEvents is true, which expands them into instances (and is required to order by startTime).",
      input: {
        calendarId: { type: "string", description: "The calendar to read: \"primary\" for the account's main calendar, or another calendar's id." },
        timeMin: { type: "string", description: "The window's start as an RFC 3339 timestamp; events ending before it are left out." },
        timeMax: { type: "string", description: "The window's end as an RFC 3339 timestamp; events starting at or after it are left out." },
        q: { type: "string", description: "Free text matched against the events' summary, description, location and attendees." },
        maxResults: { type: "number", description: "The most events to list. When omitted, the service's own page size applies (up to 250)." },
        singleEvents: { type: "boolean", description: "True expands recurring events into their instances; required when orderBy is startTime." },
        orderBy: { type: "string", description: "\"startTime\" (soonest first; needs singleEvents true) or \"updated\"." },
      },
      required: ["calendarId"],
      http: { method: "GET", path: "/calendars/{calendarId}/events", query: ["timeMin", "timeMax", "q", "maxResults", "singleEvents", "orderBy"], body: [] },
    },
    {
      name: "calendar_read_event",
      action: "calendar_read_event",
      effect: "read",
      permission: "allow",
      description: "Read one event from the connected Google account by the id calendar_list_events returned: its summary, description, location, start and end, attendees and status.",
      input: {
        calendarId: { type: "string", description: "The calendar the event is on: \"primary\" for the account's main calendar." },
        id: { type: "string", description: "The event id (the id in calendar_list_events' answer)." },
      },
      required: ["calendarId", "id"],
      http: { method: "GET", path: "/calendars/{calendarId}/events/{id}", query: [], body: [] },
    },
    {
      name: "calendar_create_event",
      action: "calendar_create_event",
      effect: "write",
      permission: "ask",
      description: "Create an event on one calendar of the connected Google account. start and end are objects: {\"dateTime\": \"2026-12-04T10:00:00+09:00\", \"timeZone\": \"Asia/Tokyo\"} for a timed event, or {\"date\": \"2026-12-04\"} for an all-day one (its end date is the day after the last day). attendees is a list of {\"email\": \"...\"} objects. The creation is verified by reading the created event back, and it can be undone by deleting the event.",
      input: {
        calendarId: { type: "string", description: "The calendar to create on: \"primary\" for the account's main calendar." },
        summary: { type: "string", description: "The event's title." },
        description: { type: "string", description: "The event's notes." },
        location: { type: "string", description: "Where the event happens." },
        start: { type: "object", description: "When the event starts: {\"dateTime\": RFC 3339 timestamp, \"timeZone\": IANA name} or {\"date\": \"YYYY-MM-DD\"} for all-day." },
        end: { type: "object", description: "When the event ends, in the same shape as start; an all-day event's end date is exclusive." },
        attendees: { type: "array", items: { type: "object" }, description: "The people invited, as {\"email\": \"...\"} objects." },
      },
      required: ["calendarId", "summary", "start", "end"],
      http: { method: "POST", path: "/calendars/{calendarId}/events", query: [], body: ["summary", "description", "location", "start", "end", "attendees"] },
      present: {
        title: "Create calendar event",
        fields: [
          { arg: "summary", label: "Title" },
          { arg: "location", label: "Location" },
          { arg: "start", label: "Start" },
          { arg: "end", label: "End" },
        ],
        preview: "description",
      },
      verify: { command: "calendar_read_event", expect: { summary: "summary" }, delay_ms: 1000 },
      reversibility: "contained",
      undo: { command: "calendar_delete_event", input: { calendarId: "calendarId", id: "id" } },
    },
    {
      name: "calendar_update_event",
      action: "calendar_update_event",
      effect: "write",
      permission: "ask",
      description: "Change fields of one event on the connected Google account: only the fields passed are changed (a patch). Pass the event's id and calendarId, and any of summary, description, location, start, end and attendees in the same shapes calendar_create_event takes. The change is verified by reading the event back.",
      input: {
        calendarId: { type: "string", description: "The calendar the event is on: \"primary\" for the account's main calendar." },
        id: { type: "string", description: "The event id (the id in calendar_list_events' answer)." },
        summary: { type: "string", description: "The event's new title." },
        description: { type: "string", description: "The event's new notes." },
        location: { type: "string", description: "The event's new location." },
        start: { type: "object", description: "The event's new start, in the same shape as calendar_create_event's start." },
        end: { type: "object", description: "The event's new end, in the same shape as calendar_create_event's end." },
        attendees: { type: "array", items: { type: "object" }, description: "The event's new attendees, as {\"email\": \"...\"} objects; replaces the list." },
      },
      required: ["calendarId", "id"],
      http: { method: "PATCH", path: "/calendars/{calendarId}/events/{id}", query: [], body: ["summary", "description", "location", "start", "end", "attendees"] },
      present: {
        title: "Change calendar event",
        fields: [
          { arg: "summary", label: "Title" },
          { arg: "location", label: "Location" },
          { arg: "start", label: "Start" },
          { arg: "end", label: "End" },
        ],
        preview: "description",
      },
      verify: { command: "calendar_read_event", expect: { summary: "summary" } },
      reversibility: "contained",
    },
    {
      name: "calendar_delete_event",
      action: "calendar_delete_event",
      effect: "write",
      permission: "ask",
      description: "Delete one event from the connected Google account. The deletion cannot be undone: the event is gone from the calendar (the service keeps no copy a tool can restore).",
      input: {
        calendarId: { type: "string", description: "The calendar the event is on: \"primary\" for the account's main calendar." },
        id: { type: "string", description: "The event id (the id in calendar_list_events' answer)." },
      },
      required: ["calendarId", "id"],
      http: { method: "DELETE", path: "/calendars/{calendarId}/events/{id}", query: [], body: [] },
      present: {
        title: "Delete calendar event",
        fields: [
          { arg: "calendarId", label: "Calendar" },
          { arg: "id", label: "Event" },
        ],
      },
      reversibility: "none",
    },
  ],
};
