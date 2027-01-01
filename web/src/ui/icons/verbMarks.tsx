import { createLucideIcon, type LucideIcon } from 'lucide-react';
import type { ElementAction } from '@/Function/shared/elementActionKinds';

// The marks of an Element's verbs, one family: lines of one weight with round
// ends on the 24 grid, no fills, and no more than two or three strokes each,
// so they still read at 12px. Lines are drawn at Lucide's own 2.

const mark = (name: string, ...paths: string[]): LucideIcon =>
  createLucideIcon(name, paths.map((d, i) => ['path', { d, key: String(i) }]));

export const VERB_MARK: Record<ElementAction, LucideIcon> = {
  // A road that parts in two.
  judge: mark('VerbJudge', 'M12 20.500v-7L5 6.500M12 13.500l7-7', 'M5 11.500v-5h5M14 6.500h5v5'),
  // Arriving at the line: settled.
  decide: mark('VerbDecide', 'M4 12h10.500', 'M10 7.500l4.500 4.500-4.500 4.500', 'M19.500 5v14'),
  approve: mark('VerbApprove', 'M20.500 12a8.500 8.500 0 1 1-17 0 8.500 8.500 0 0 1 17 0Z', 'M8.300 12.300l2.600 2.600 4.900-5.300'),
  answer: mark('VerbAnswer', 'M12 4c5 0 8.500 3.200 8.500 7.300S17 18.600 12 18.600c-.9 0-1.700-.1-2.500-.3L5 20.500l.9-4C4.400 15.200 3.500 13.400 3.500 11.300 3.500 7.200 7 4 12 4Z', 'M8.500 11.300h7'),
  // Bars one after another, as on a timeline.
  plan: mark('VerbPlan', 'M4 6.500h9M7.500 12h9M11 17.500h9'),
  research: mark('VerbResearch', 'M17.100 10.800a6.300 6.300 0 1 1-12.600 0 6.300 6.300 0 0 1 12.600 0Z', 'M15.500 15.500 20 20'),
  create: mark('VerbCreate', 'M12 5v14M5 12h14'),
  execute: mark('VerbExecute', 'M8 5.800v12.400c0 .9 1 1.400 1.700.9l9-6.200c.6-.4.6-1.400 0-1.800l-9-6.200C9 4.400 8 4.900 8 5.800Z'),
  // Ticked twice: looked at again.
  verify: mark('VerbVerify', 'M3 12.800l4.300 4.300L16 7.500', 'M12.500 16.600l.5.500L21 8'),
  report: mark('VerbReport', 'M5 4.500h14v15H5Z', 'M9 9.500h6M9 14h3.500'),
  send: mark('VerbSend', 'M6.500 17.500l11-11', 'M9 6.500h8.500V15'),
  // From one to the next.
  delegate: mark('VerbDelegate', 'M9.500 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', 'M9.500 12H20', 'M16 8l4 4-4 4'),
  monitor: mark('VerbMonitor', 'M2.800 12C5 8 8.200 6 12 6s7 2 9.200 6c-2.200 4-5.400 6-9.200 6s-7-2-9.200-6Z', 'M14.600 12a2.600 2.600 0 1 1-5.200 0 2.600 2.600 0 0 1 5.200 0Z'),
};
