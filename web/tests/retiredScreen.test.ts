import { describe, expect, it } from 'vitest';
import { retiredScreen } from '@/Frame/shownView';
import { VIEW_REGISTRY } from '@/Frame/viewRegistry';

describe('a view the shell no longer has', () => {
  it('reads My Elements as the Elements tab of My profile', () => {
    expect(retiredScreen('my-elements')).toEqual({ view: 'profile', navigation: { profileTab: 'elements' } });
  });

  it('leaves every view the shell has alone', () => {
    for (const view of Object.keys(VIEW_REGISTRY)) expect(retiredScreen(view)).toBeNull();
  });

  it('lands on a view the shell has', () => {
    expect(Object.keys(VIEW_REGISTRY)).toContain(retiredScreen('my-elements')?.view);
  });
});
