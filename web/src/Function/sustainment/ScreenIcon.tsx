'use client';

import { BarChart3, CalendarDays, ClipboardList, FileText, MapPin, Package, Receipt, Users } from '@/ui/icons';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import type { Screen } from './screens';

/** A screen's icon: its own, else one for what it shows. */
export function ScreenIcon({ screen, size }: { screen: Screen; size: number }) {
  const kind = screen.type?.kind;
  const Fallback = screen.view ? BarChart3 : screen.layout === 'calendar' ? CalendarDays
    : kind === 'party' ? Users : kind === 'resource' ? Package : kind === 'place' ? MapPin : kind === 'document' ? FileText
      : kind === 'fact' ? Receipt : ClipboardList;
  return <ItemIcon icon={screen.icon} size={size} fallback={<Fallback size={size} />} />;
}
