import { describe, expect, it } from 'vitest';
import { openScreenFrom, openTabsFrom } from '@/Frame/openScreen';

const isView = (v: string) => ['inbox', 'portfolio', 'settings', 'tables', 'profile'].includes(v);

describe('the open screen a reload comes back to', () => {
  it('reads back the view, where it was, and the Settings page', () => {
    const s = openScreenFrom({
      view: 'settings', navigation: { objectId: null, portfolioId: 's1' },
      settingsReturn: 'portfolio', settings: { section: 'connectors', tab: 'gone' },
    }, isView);
    expect(s).toEqual({
      view: 'settings', navigation: { objectId: null, portfolioId: 's1' },
      settingsReturn: 'portfolio', settings: { section: 'connectors' },
    });
  });

  it('drops a one-time request riding on the navigation', () => {
    const s = openScreenFrom({ view: 'portfolio', navigation: { objectId: null, portfolioCreate: true } }, isView);
    expect(s?.navigation).toEqual({ objectId: null });
  });

  it('opens the home view for a view the shell does not have or an unreadable entry', () => {
    expect(openScreenFrom({ view: 'gone', navigation: {} }, isView)).toBeNull();
    expect(openScreenFrom({ view: 'inbox' }, isView)).toBeNull();
    expect(openScreenFrom('inbox', isView)).toBeNull();
    expect(openScreenFrom(null, isView)).toBeNull();
  });

  it('opens a stored My Elements as the Elements tab of My profile', () => {
    const s = openScreenFrom({ view: 'my-elements', navigation: { objectId: null } }, isView);
    expect(s?.view).toBe('profile');
    expect(s?.navigation).toEqual({ objectId: null, profileTab: 'elements' });
  });

  it('opens a Portfolio screen stored under the names strategy and strategyId', () => {
    const s = openScreenFrom({
      view: 'strategy', navigation: { objectId: null, strategyId: 's1', strategyCreate: true, elementReturn: { view: 'strategy', objectId: null, strategyId: 's2' } },
      settingsReturn: 'strategy',
    }, isView);
    expect(s?.view).toBe('portfolio');
    expect(s?.navigation).toEqual({ objectId: null, portfolioId: 's1', elementReturn: { view: 'portfolio', objectId: null, portfolioId: 's2' } });
    expect(s?.settingsReturn).toBe('portfolio');
  });

  it('forgets a Back target that is not a view', () => {
    expect(openScreenFrom({ view: 'portfolio', navigation: { elementReturn: { view: 'gone' } } }, isView)?.navigation.elementReturn).toBeNull();
    expect(openScreenFrom({ view: 'portfolio', navigation: { elementReturn: { view: 'inbox' } } }, isView)?.navigation.elementReturn).toEqual({ view: 'inbox' });
    expect(openScreenFrom({ view: 'settings', navigation: { objectId: 'o1' }, settingsReturn: 'gone' }, isView)?.settingsReturn).toBeNull();
  });
});

describe('the tabs a reload comes back to', () => {
  const at = (view: string, portfolioId?: string) => ({ view, navigation: { objectId: null, ...(portfolioId ? { portfolioId } : {}) } });

  it('reads back each tab and the one in front', () => {
    const open = { tabs: [at('inbox'), at('portfolio', 'p1')], active: 1 };
    expect(openTabsFrom(open, isView)).toEqual(open);
  });

  it('leaves out a tab it can no longer read and still points at the one in front', () => {
    expect(openTabsFrom({ tabs: [at('gone'), at('portfolio', 'p1')], active: 1 }, isView)).toEqual({ tabs: [at('portfolio', 'p1')], active: 0 });
  });

  it('reads nothing when the tab in front is gone or the entry is not one', () => {
    expect(openTabsFrom({ tabs: [at('inbox'), at('gone')], active: 1 }, isView)).toBeNull();
    expect(openTabsFrom({ tabs: [at('inbox')], active: 4 }, isView)).toBeNull();
    expect(openTabsFrom('inbox', isView)).toBeNull();
  });
});
