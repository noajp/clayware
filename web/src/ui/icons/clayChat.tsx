import { createLucideIcon } from 'lucide-react';

// Clay's chat, drawn as a Lucide icon (24 grid, 2 line, round ends): Lucide's
// round speech bubble, lowered, with Clay's crown rising from its top edge and
// the ghost's two eyes inside. The rail's entry to Clay.
export const ClayChat = createLucideIcon('ClayChat', [
  ['path', { d: 'M8.81 19.72A7 7 0 1 0 5.78 16.69L4.22 21.28Z', key: 'bubble' }],
  ['path', { d: 'M8.6 7.4 7.8 3.2l2.4 2 1.8-2.6 1.8 2.6 2.4-2-.8 4.2', key: 'crown' }],
  ['ellipse', { cx: '9.6', cy: '13.3', rx: '1.05', ry: '1.4', fill: 'currentColor', stroke: 'none', key: 'eye-l' }],
  ['ellipse', { cx: '14.4', cy: '13.3', rx: '1.05', ry: '1.4', fill: 'currentColor', stroke: 'none', key: 'eye-r' }],
]);
