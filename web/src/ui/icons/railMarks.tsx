import { createLucideIcon, type LucideProps } from 'lucide-react';

// The rail's line marks, drawn as Lucide icons (24 grid, round ends) so they
// sit with Lucide's lines and take a stroke weight. They are drawn at
// Lucide's own 2 (RAIL_STROKE), the weight of the rail's other line icons
// (Team, Settings), so the rail reads as one set.
export const RAIL_STROKE = 2;

// The Agent: a hexagon lying on its side with two upright eyes — the Agent's face.
// The rail's entry to the Agent.
const ChatBubble = createLucideIcon('ClayChat', [
  ['path', { d: 'M2.5 12 7 4h10l4.5 8-4.5 8H7Z', key: 'face' }],
  ['path', { d: 'M10 11.25v1.5', key: 'eye-left' }],
  ['path', { d: 'M14 11.25v1.5', key: 'eye-right' }],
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
// Notebook: a page with rounded corners being written on — a pen at its
// lower right corner, over two lines of text.
const PenPage = createLucideIcon('NotePen', [
  ['path', { d: 'M13 21H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5v5', key: 'page' }],
  ['path', { d: 'M7.5 9h9M7.5 13h5', key: 'lines' }],
  ['path', { d: 'm19.5 15.5 1.5 1.5-4.5 4.5H15V20Z', key: 'pen' }],
]);

export const ClayChat = (props: LucideProps) => <ChatBubble strokeWidth={RAIL_STROKE} {...props} />;
export const ActivityCheck = (props: LucideProps) => <CheckBox strokeWidth={RAIL_STROKE} {...props} />;
export const RailPlus = (props: LucideProps) => <PlusBox strokeWidth={RAIL_STROKE} {...props} />;
export const NotePen = (props: LucideProps) => <PenPage strokeWidth={RAIL_STROKE} {...props} />;
