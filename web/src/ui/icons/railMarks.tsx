import { createLucideIcon, type LucideProps } from 'lucide-react';

// The rail's line marks, drawn as Lucide icons (24 grid, round ends) so they
// sit with Lucide's lines and take a stroke weight. On the rail they are
// drawn a little finer than Lucide's 2 (RAIL_STROKE), so the lines stay
// light beside the solid marks.
export const RAIL_STROKE = 1.8;

// Clay: a speech bubble, a wide oval with a small tail curling out at its
// lower left — talking to Clay. The rail's entry to Clay.
const ChatBubble = createLucideIcon('ClayChat', [
  ['path', { d: 'M7.31 19.23A10 8.75 0 1 0 3.81 16.52C3.75 17.9 3.4 19.4 2.75 20.5C4.4 20.55 5.95 20.1 7.31 19.23Z', key: 'bubble' }],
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
