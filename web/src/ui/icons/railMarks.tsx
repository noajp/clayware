import { createLucideIcon, type LucideProps } from 'lucide-react';

// The rail's line marks, drawn as Lucide icons (24 grid, round ends) so they
// sit with Lucide's lines and take a stroke weight. On the rail they are
// drawn a little heavier than Lucide's 2 (RAIL_STROKE), to stand as firmly
// as the solid marks beside them.
export const RAIL_STROKE = 2.25;

// Clay: a round speech bubble — talking to Clay. The rail's entry to Clay.
const ChatBubble = createLucideIcon('ClayChat', [
  ['path', { d: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z', key: 'bubble' }],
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
