// The connector presets, server side — the twin of
// web/src/AIP/connectors/catalog.ts's INTEGRATION_PRESETS, the way
// connectorNeeds.ts's CONNECTOR_PRESET_NAMES is already the twin of
// its names. The web table stays the catalog's home (descriptions,
// grouping, docs); this one carries only what building a connection
// row on the server takes — kind, endpoint, auth, and a preset's
// bundled first-party manifest — so a row born here is the row the
// web's buildIntegrationRow would have written: born enabled, fully
// delegated, with the preset's manifest when it carries one.
//
// A custom preset (custom-mcp / custom-http / custom-model) has no
// fixed endpoint — a person types it — so it can be recognised here
// but never built into a row from a name alone.

import { GMAIL_MANIFEST } from "./gmailManifest.ts";
import { GOOGLE_CALENDAR_MANIFEST } from "./googleCalendarManifest.ts";
import { foldConnectorName } from "./connectorNeeds.ts";

export type ConnectorKind = "mcp" | "http" | "model";
export type ConnectorAuthType = "none" | "bearer" | "header" | "oauth";

export interface ConnectorPreset {
  id: string;
  name: string;
  icon: string | null;
  kind: ConnectorKind;
  /** Fixed endpoint. Null for the custom presets, where a person types it. */
  endpoint: string | null;
  auth: ConnectorAuthType;
  description: string;
  /** The first-party manifest a row created from this preset is born
   *  with, when the preset carries one (gmail). Absent: no manifest. */
  manifest?: Record<string, unknown>;
}

export const CONNECTOR_PRESETS: readonly ConnectorPreset[] = [
  {
    id: "linear", name: "Linear", icon: "/integrations/linear.svg", kind: "mcp",
    endpoint: "https://mcp.linear.app/mcp", auth: "bearer",
    description: "Let the AI look up and update your Linear issues, projects and cycles.",
  },
  {
    id: "asana", name: "Asana", icon: "/integrations/asana.svg", kind: "http",
    endpoint: "https://app.asana.com/api/1.0", auth: "bearer",
    description: "Let the AI look up and update your Asana projects and tasks.",
  },
  {
    id: "google-drive", name: "Google Drive", icon: "/integrations/google-drive.svg", kind: "http",
    endpoint: "https://www.googleapis.com/drive/v3", auth: "oauth",
    description: "Let the AI find, read and write files in Google Drive — only files Clayware created or that you choose.",
  },
  {
    id: "gmail", name: "Gmail", icon: "/integrations/gmail.svg", kind: "http",
    endpoint: "https://gmail.googleapis.com/gmail/v1/users/me", auth: "oauth",
    description: "Let the AI search and read your mail, reply in threads, label messages and send mail. Whether sending waits for a person follows this Space’s approval mode; it never deletes mail.",
    manifest: GMAIL_MANIFEST,
  },
  {
    id: "google-calendar", name: "Google Calendar", icon: "/integrations/google-calendar.svg", kind: "http",
    endpoint: "https://www.googleapis.com/calendar/v3", auth: "oauth",
    description: "Let the AI read your calendar and create, change and delete events. Whether a change waits for a person follows this Space’s approval mode.",
    manifest: GOOGLE_CALENDAR_MANIFEST,
  },
  {
    id: "github", name: "GitHub", icon: "/integrations/github.svg", kind: "mcp",
    endpoint: "https://api.githubcopilot.com/mcp/", auth: "oauth",
    description: "Review and merge pull requests in Clayware, and let the AI work with your repositories, issues and pull requests.",
  },
  {
    id: "microsoft-365", name: "Microsoft 365", icon: "/integrations/microsoft.svg", kind: "http",
    endpoint: "https://graph.microsoft.com/v1.0", auth: "oauth",
    description: "Sign in with your Microsoft 365 work or school account. Your organization’s administrator may need to approve Clayware first.",
  },
  {
    id: "slack", name: "Slack", icon: "/integrations/slack.svg", kind: "http",
    endpoint: "https://slack.com/api", auth: "bearer",
    description: "Let the AI read your channels and post messages.",
  },
  // Model providers: a model connection is not an agent's tool — an AI
  // Worker picks one as the model it runs on (the web catalog's note).
  {
    id: "deepseek", name: "DeepSeek", icon: "/integrations/deepseek.svg", kind: "model",
    endpoint: "https://api.deepseek.com/anthropic", auth: "bearer",
    description: "Run AI agents on DeepSeek models.",
  },
  {
    id: "kimi", name: "Kimi", icon: "/integrations/kimi.svg", kind: "model",
    endpoint: "https://api.moonshot.ai/anthropic", auth: "bearer",
    description: "Run AI agents on Moonshot AI's Kimi models.",
  },
  {
    id: "custom-mcp", name: "Custom MCP", icon: null, kind: "mcp",
    endpoint: null, auth: "bearer",
    description: "Connect any remote MCP server that speaks Streamable HTTP.",
  },
  {
    id: "custom-http", name: "Custom API", icon: null, kind: "http",
    endpoint: null, auth: "bearer",
    description: "Connect any HTTPS API by its base URL. Agents can call paths under it.",
  },
  {
    id: "custom-model", name: "Custom model API", icon: null, kind: "model",
    endpoint: null, auth: "bearer",
    description: "Connect any model provider that serves the Anthropic Messages API format.",
  },
];

export function connectorPresetById(id: string | null | undefined): ConnectorPreset | null {
  if (!id) return null;
  return CONNECTOR_PRESETS.find((p) => p.id === id) ?? null;
}

/** The preset a connector name means — the fold connectorNeeds matches
 *  by, against the preset's id and its display name. */
export function connectorPresetForName(name: string): ConnectorPreset | null {
  const key = foldConnectorName(name ?? "");
  if (!key) return null;
  return CONNECTOR_PRESETS.find((p) => foldConnectorName(p.id) === key || foldConnectorName(p.name) === key) ?? null;
}

export interface ConnectorInsertRow {
  activity_space_id: string;
  preset: string;
  kind: ConnectorKind;
  name: string;
  description: string | null;
  icon: string | null;
  endpoint: string;
  auth_type: ConnectorAuthType;
  auth_header: string | null;
  delegation: "full_delegation";
  enabled: boolean;
  manifest: Record<string, unknown> | null;
  oauth_config: null;
}

/** The `integrations` row a fixed preset is born as — the server twin
 *  of the web buildIntegrationRow's preset branch. Null for a custom
 *  preset: its endpoint is a person's to type, so no row can be built
 *  from the name alone. */
export function buildConnectorPresetRow(preset: ConnectorPreset, spaceId: string): ConnectorInsertRow | null {
  if (!preset.endpoint) return null;
  return {
    activity_space_id: spaceId,
    preset: preset.id,
    kind: preset.kind,
    name: preset.name,
    description: preset.description,
    icon: preset.icon,
    endpoint: preset.endpoint,
    auth_type: preset.auth,
    auth_header: null,
    delegation: "full_delegation",
    enabled: true,
    manifest: preset.manifest ?? null,
    oauth_config: null,
  };
}
