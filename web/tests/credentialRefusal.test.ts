import { describe, expect, it } from 'vitest';

// isCredentialRefusal (_shared/integrationClient.ts): what the chat records
// as a connection's sign-in state. A refused credential counts; a 403 that
// a new sign-in cannot fix (scope, share, quota, rate limit) does not.

const client = await import(new URL('../../supabase/functions/_shared/integrationClient.ts', import.meta.url).pathname) as unknown as {
  isCredentialRefusal: (m: string) => boolean;
};
const tools = await import(new URL('../../supabase/functions/_shared/integrationTools.ts', import.meta.url).pathname) as unknown as {
  signedOutRefusal: (name: string) => string;
};

describe('isCredentialRefusal', () => {
  it('counts a refused or missing credential', () => {
    expect(client.isCredentialRefusal('Google Drive: HTTP 401 Request had invalid authentication credentials.')).toBe(true);
    expect(client.isCredentialRefusal(tools.signedOutRefusal('Gmail'))).toBe(true);
    expect(client.isCredentialRefusal('HTTP 400 {"error":"invalid_grant"}')).toBe(true);
    expect(client.isCredentialRefusal('GitHub: Bad credentials')).toBe(true);
  });

  it('does not count a 403 a new sign-in cannot fix', () => {
    expect(client.isCredentialRefusal('Google Drive: HTTP 403 The user has not granted the app 1234 write access to the file abc.')).toBe(false);
    expect(client.isCredentialRefusal('Google Drive: HTTP 403 The user\'s Drive storage quota has been exceeded.')).toBe(false);
    expect(client.isCredentialRefusal('Google Drive: HTTP 403 User rate limit exceeded.')).toBe(false);
    expect(client.isCredentialRefusal('HTTP 403 Resource not accessible by integration')).toBe(false);
  });
});
