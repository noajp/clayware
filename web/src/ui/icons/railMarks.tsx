import { createLucideIcon, type LucideProps } from 'lucide-react';

// The rail's line marks, drawn as Lucide icons (24 grid, round ends) so they
// sit with Lucide's lines and take a stroke weight. They are drawn at
// Lucide's own 2 (RAIL_STROKE), the weight of the rail's other line icons
// (Team, Settings), so the rail reads as one set.
export const RAIL_STROKE = 2;

// Clay: a hexagon lying on its side with two upright eyes — Clay's face.
// The rail's entry to Clay.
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
// Notebook: three dots, each with its line, in the same rounded box as
// Activity — a list of notes.
const DotList = createLucideIcon('NoteDots', [
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '5', key: 'box' }],
  ['path', { d: 'M8 8h.01M8 12h.01M8 16h.01', key: 'dots' }],
  ['path', { d: 'M11.5 8h4.5M11.5 12h4.5M11.5 16h4.5', key: 'lines' }],
]);

export const ClayChat = (props: LucideProps) => <ChatBubble strokeWidth={RAIL_STROKE} {...props} />;
export const ActivityCheck = (props: LucideProps) => <CheckBox strokeWidth={RAIL_STROKE} {...props} />;
export const RailPlus = (props: LucideProps) => <PlusBox strokeWidth={RAIL_STROKE} {...props} />;
export const NoteDots = (props: LucideProps) => <DotList strokeWidth={RAIL_STROKE} {...props} />;
