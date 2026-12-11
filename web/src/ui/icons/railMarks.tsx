import { createLucideIcon, type LucideProps } from 'lucide-react';

// The rail's line marks, drawn as Lucide icons (24 grid, round ends) so they
// sit with Lucide's lines and take a stroke weight. On the rail they are
// drawn a hair heavier than Lucide's 2 (RAIL_STROKE), to stand beside the
// solid marks without looking heavy.
export const RAIL_STROKE = 2.1;

// Clay: a speech bubble, a wide oval with a small tail curling out at its
// lower left — talking to Clay. The rail's entry to Clay.
const ChatBubble = createLucideIcon('ClayChat', [
  ['path', { d: 'M7.31 17.84A10 7.75 0 1 0 3.81 15.45C3.75 16.9 3.4 18.2 2.75 19.2C4.4 19.25 5.95 18.75 7.31 17.84Z', key: 'bubble' }],
]);
// Activity: a ticked box with round corners — the work that gets done.
const CheckBox = createLucideIcon('ActivityCheck', [
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '5', key: 'box' }],
  ['path', { d: 'm8.25 12.25 2.5 2.5 5-5.25', key: 'tick' }],
]);
// Making something: a plus in the same box.
const PlusBox = createLucideIcon('RailPlus', [
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '5', key: 'box' }],
  ['path', { d: 'M12 8v8M8 12h8', key: 'plus' }],
]);

export const ClayChat = (props: LucideProps) => <ChatBubble strokeWidth={RAIL_STROKE} {...props} />;
export const ActivityCheck = (props: LucideProps) => <CheckBox strokeWidth={RAIL_STROKE} {...props} />;
export const RailPlus = (props: LucideProps) => <PlusBox strokeWidth={RAIL_STROKE} {...props} />;
