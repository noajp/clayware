'use client';

import { TypeShapes } from '@/ui/icons';

// The Type icon — a triangle over a square and a circle, solid: "what kind
// of thing". Stands for the `type` facet of an Element or Object. Accepts
// `size` (group-by chips) or `className` (rail / dropdown, where size-* +
// text-* set dimensions and colour).
export const ElementTypeIcon = ({ size = 16, className }: { size?: number; className?: string }) => (
  <TypeShapes size={size} className={className} />
);

// Object concept icon — re-exported from the canonical concept-icon source so
// the cube glyph never drifts from the sidebar nav / detail-rail Object icon.
export { ObjectIcon } from '@/Function/shared/conceptIcons';
