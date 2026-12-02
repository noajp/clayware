'use client';

import { useMemo } from 'react';
import { changeSpaceTypes, useSpaceSettings } from '@/hooks/spaceSettingsData';
import { settingsErrorMessage, spaceTypes, type TypeKind } from '@/Function/settings/spaceCatalog';

/** The Element and Object types of a Space (the open one's unless another is
 *  named — an Object the viewer was invited to is of another), and adding to
 *  or taking from them. */
export function useSpaceTypes(of?: string | null) {
  const { spaceId, settings, canEdit } = useSpaceSettings(of);
  return useMemo(() => {
    const change = async (kind: TypeKind, what: { add?: string; remove?: string }) => {
      try {
        if (!spaceId) throw Object.assign(new Error('No Space'), { code: '42501' });
        await changeSpaceTypes(spaceId, kind, what);
      } catch (e) {
        throw new Error(settingsErrorMessage(e));
      }
    };
    return {
      elementTypes: spaceTypes(settings, 'element').map((type) => type.name),
      objectTypes: spaceTypes(settings, 'object').map((type) => type.name),
      canAdd: canEdit,
      addElementType: (name: string) => change('element', { add: name }),
      removeElementType: (name: string) => change('element', { remove: name }),
      addObjectType: (name: string) => change('object', { add: name }),
    };
  }, [spaceId, settings, canEdit]);
}
