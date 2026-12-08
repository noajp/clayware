// CM-10: MCP OAuth 2.1 automatic discovery (RFC 9728 Protected Resource Metadata
// -> RFC 8414 Authorization Server Metadata -> optional dynamic registration).
// Pure metadata parsers + injectable-fetch discovery; every discovered endpoint
// is validated with `isSafeEndpoint` before any network call or return.

import { isSafeEndpoint } from "./integrationClient.ts";

export interface ParsedWwwAuthenticate {
  scheme: string;
  realm?: string;
  resourceMetadata?: string;
  scope?: string;
  error?: string;
}

export interface ProtectedResourceMeta {
  resource: string;
  authorizationServers: string[];
  scopesSupported: string[];
}

export interface AuthorizationServerMeta {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopesSupported: string[];
}

export interface DiscoveredMcpOAuth {
  resource: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopes: string[];
}

/** Pure. Parses a `WWW-Authenticate: Bearer ...` header into key/value params. */
export function parseWwwAuthenticate(header: string | null | undefined): ParsedWwwAuthenticate | null {
  if (!header || typeof header !== "string") return null;
  const trimmed = header.trim();
  const schemeMatch = /^([A-Za-z]+)\s+(.+)$/.exec(trimmed);
  if (!schemeMatch) return null;
  const scheme = schemeMatch[1];
  const rest = schemeMatch[2];
  const params: Record<string, string> = {};
  const re = /([a-zA-Z0-9_-]+)=(?:"([^"]*)"|([^\s,]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest)) !== null) {
    params[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  }
  return {
    scheme,
    ...(params.realm ? { realm: params.realm } : {}),
    ...(params.resource_metadata ? { resourceMetadata: params.resource_metadata } : {}),
    ...(params.scope ? { scope: params.scope } : {}),
    ...(params.error ? { error: params.error } : {}),
  };
}

/** Pure. Validates RFC 9728 Protected Resource Metadata JSON. */
export function parseProtectedResourceMetadata(raw: unknown): ProtectedResourceMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const resource = typeof r.resource === "string" ? r.resource.trim() : "";
  if (!resource || !isSafeEndpoint(resource)) return null;
  const servers = Array.isArray(r.authorization_servers)
    ? r.authorization_servers.filter((s): s is string => typeof s === "string" && isSafeEndpoint(s.trim())).map((s) => s.trim())
    : [];
  if (servers.length === 0) return null;
  const scopesSupported = Array.isArray(r.scopes_supported)
    ? r.scopes_supported.filter((s): s is string => typeof s === "string" && s.trim() !== "").map((s) => s.trim())
    : [];
  return { resource, authorizationServers: servers, scopesSupported };
}

/** Pure. Builds candidate RFC 8414 metadata URLs for an issuer URL. */
export function authorizationServerMetadataUrls(issuer: string): string[] {
  try {
    const u = new URL(issuer);
    const path = u.pathname.replace(/\/+$/, "");
    const urls: string[] = [];
    if (path && path !== "/") {
      urls.push(`${u.origin}/.well-known/oauth-authorization-server${path}`);
      urls.push(`${u.origin}${path}/.well-known/oauth-authorization-server`);
    } else {
      urls.push(`${u.origin}/.well-known/oauth-authorization-server`);
    }
    return urls.filter((x) => isSafeEndpoint(x));
  } catch {
    return [];
  }
}

/** Pure. Validates RFC 8414 Authorization Server Metadata with strict issuer match & SSRF guard. */
export function parseAuthorizationServerMetadata(
  raw: unknown,
  expectedIssuer: string,
): AuthorizationServerMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const issuer = typeof r.issuer === "string" ? r.issuer.trim().replace(/\/+$/, "") : "";
  const expected = expectedIssuer.trim().replace(/\/+$/, "");
  if (!issuer || issuer !== expected) return null;
  const authorizationEndpoint = typeof r.authorization_endpoint === "string" ? r.authorization_endpoint.trim() : "";
  const tokenEndpoint = typeof r.token_endpoint === "string" ? r.token_endpoint.trim() : "";
  if (!isSafeEndpoint(authorizationEndpoint) || !isSafeEndpoint(tokenEndpoint)) return null;
  const regRaw = typeof r.registration_endpoint === "string" ? r.registration_endpoint.trim() : "";
  const registrationEndpoint = regRaw && isSafeEndpoint(regRaw) ? regRaw : undefined;
  const scopesSupported = Array.isArray(r.scopes_supported)
    ? r.scopes_supported.filter((s): s is string => typeof s === "string" && s.trim() !== "").map((s) => s.trim())
    : [];
  return {
    issuer,
    authorizationEndpoint,
    tokenEndpoint,
    ...(registrationEndpoint ? { registrationEndpoint } : {}),
    scopesSupported,
  };
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Runs MCP OAuth 2.1 discovery from a 401 WWW-Authenticate header (or well-known fallback). */
export async function discoverMcpOAuth(
  endpoint: string,
  wwwAuthenticateHeader: string | null | undefined,
  fetchImpl: FetchLike = fetch,
): Promise<DiscoveredMcpOAuth | null> {
  if (!isSafeEndpoint(endpoint)) return null;
  const parsedAuth = parseWwwAuthenticate(wwwAuthenticateHeader);
  const candidates: string[] = [];
  if (parsedAuth?.resourceMetadata && isSafeEndpoint(parsedAuth.resourceMetadata)) {
    candidates.push(parsedAuth.resourceMetadata);
  }
  try {
    const u = new URL(endpoint);
    const cleanPath = u.pathname.replace(/\/+$/, "");
    candidates.push(`${u.origin}${cleanPath}/.well-known/oauth-protected-resource`);
    candidates.push(`${u.origin}/.well-known/oauth-protected-resource`);
  } catch {
    return null;
  }

  let prm: ProtectedResourceMeta | null = null;
  for (const url of [...new Set(candidates)]) {
    if (!isSafeEndpoint(url)) continue;
    try {
      const res = await fetchImpl(url, { method: "GET", headers: { accept: "application/json" }, redirect: "manual" });
      if (!res.ok) continue;
      prm = parseProtectedResourceMetadata(await res.json().catch(() => null));
      if (prm) break;
    } catch { /* try next */ }
  }
  if (!prm) return null;

  for (const issuer of prm.authorizationServers) {
    for (const metaUrl of authorizationServerMetadataUrls(issuer)) {
      try {
        const res = await fetchImpl(metaUrl, { method: "GET", headers: { accept: "application/json" }, redirect: "manual" });
        if (!res.ok) continue;
        const asm = parseAuthorizationServerMetadata(await res.json().catch(() => null), issuer);
        if (!asm) continue;
        const scopes = parsedAuth?.scope
          ? parsedAuth.scope.split(/\s+/).filter(Boolean)
          : (prm.scopesSupported.length ? prm.scopesSupported : asm.scopesSupported);
        return {
          resource: prm.resource,
          issuer: asm.issuer,
          authorizationEndpoint: asm.authorizationEndpoint,
          tokenEndpoint: asm.tokenEndpoint,
          ...(asm.registrationEndpoint ? { registrationEndpoint: asm.registrationEndpoint } : {}),
          scopes,
        };
      } catch { /* try next */ }
    }
  }
  return null;
}
