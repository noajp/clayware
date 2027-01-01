import { describe, expect, it } from 'vitest';
import { isAccountGone } from '@/hooks/authSession';

describe('isAccountGone', () => {
  it('is true only when Auth says the account or its session no longer exists', () => {
    expect(isAccountGone({ code: 'user_not_found', status: 403 })).toBe(true);
    expect(isAccountGone({ code: 'session_not_found', status: 403 })).toBe(true);
    expect(isAccountGone({ name: 'AuthSessionMissingError', status: 400 })).toBe(true);
  });

  it('never signs someone out because Auth could not be reached', () => {
    expect(isAccountGone(null)).toBe(false);
    expect(isAccountGone({ name: 'AuthRetryableFetchError', status: 0 })).toBe(false);
    expect(isAccountGone({ name: 'AuthApiError', code: 'over_request_rate_limit', status: 429 })).toBe(false);
  });
});
