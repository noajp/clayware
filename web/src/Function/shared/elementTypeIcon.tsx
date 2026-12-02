'use client';

import { useMemo, type ReactNode } from 'react';
import { useSpaceSettings } from '@/hooks/spaceSettingsData';
import { typeIconsOf, type TypeKind } from '@/Function/settings/spaceCatalog';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { ElementIcon, ObjectIcon } from '@/Function/shared/conceptIcons';

// The icon an Element or Object type wears. The Space remembers one per type
// name (space_settings.element_type_icons / object_type_icons); a name with
// none — and "no type" — shows the concept's own mark. Names are matched
// without case, as the type lists are.

/** Type name (lowercased) → icon, of the open Space. */
export function useTypeIcons(kind: TypeKind): ReadonlyMap<string, string> {
  const { settings } = useSpaceSettings();
  return useMemo(() => {
    const out = new Map<string, string>();
    for (const [name, icon] of Object.entries(typeIconsOf(settings, kind))) {
      if (typeof icon === 'string' && icon) out.set(name.toLowerCase(), icon);
    }
    return out;
  }, [settings, kind]);
}

/** The concept's own mark, for a type with no icon. */
export function typeFallbackIcon(kind: TypeKind, size: number): ReactNode {
  return kind === 'object' ? <ObjectIcon size={size} /> : <ElementIcon size={size} />;
}

/** The mark for one type name; null or unknown shows the concept's mark. */
export function TypeMark({ type, icons, kind = 'element', size = 14 }: {
  type: string | null | undefined;
  icons: ReadonlyMap<string, string>;
  kind?: TypeKind;
  size?: number;
}) {
  const icon = type ? icons.get(type.toLowerCase()) ?? null : null;
  return (
    <span className="flex shrink-0 text-muted-foreground">
      <ItemIcon icon={icon} color={null} size={size} fallback={typeFallbackIcon(kind, size)} />
    </span>
  );
}
