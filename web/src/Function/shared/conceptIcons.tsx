import { Box, BoxLine, ComponentLine, MessageCircle, Files } from '@/ui/icons';

/**
 * Canonical concept → glyph mapping for the Execution layer's units.
 *
 *   Object  → BoxLine       (the mid-level structural unit)
 *   Element → ComponentLine (the smallest executable unit)
 *   Message → MessageCircle (anything someone said: a comment, a
 *                            notification about one)
 *
 * The message glyph is round on purpose. A speech bubble is the one mark in
 * this set that stands for an utterance rather than a container, and the
 * square-cornered variant read as a third box beside Object and Element —
 * which is exactly the confusion the mapping exists to prevent.
 *
 * This is the single source of truth for the concept↔icon pairing. Every
 * surface — sidebar nav, Object & Element detail rails, list rows, pickers,
 * empty states — imports its glyph from here, so the mapping can never drift
 * between two places. Change a concept's icon once, here.
 *
 * They share one signature (size / strokeWidth / className) so they're
 * drop-in interchangeable wherever a concept mark is rendered.
 */
type ConceptIconProps = { size?: number; strokeWidth?: number; className?: string };

const makeConceptIcon = (Glyph: typeof Box, displayName: string) => {
  const ConceptIcon = ({ size = 16, strokeWidth = 2, className }: ConceptIconProps) => (
    <Glyph size={size} strokeWidth={strokeWidth} className={className} />
  );
  ConceptIcon.displayName = displayName;
  return ConceptIcon;
};

export const ObjectIcon = makeConceptIcon(BoxLine, 'ObjectIcon');
export const ElementIcon = makeConceptIcon(ComponentLine, 'ElementIcon');

/**
 * Comments and notifications about them. One glyph, because they are
 * one idea seen from three places — a comment on an Element, a message in a
 * conversation, and the Inbox row that tells you one arrived are all "somebody
 * said something".
 */
export const MessageIcon = makeConceptIcon(MessageCircle, 'MessageIcon');

export const FilesIcon = makeConceptIcon(Files, 'FilesIcon');
