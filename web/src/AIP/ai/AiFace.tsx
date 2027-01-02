import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { parseItemIcon } from '@/Function/shared/itemIcon/itemIconValue';
import { DEFAULT_AI_NAME, type AiDefinition } from './aiCreatorModel';
import { CharacterFace, characterOf, characterOfJob } from './character';

// An Agent's face: a character drawn in one line (character.tsx), or the
// hexagon — as a line with eyes for the Agent everyone starts with, filled
// with the Agent's colour round an icon a person chose or the first letter of
// its name. A picture takes the hexagon's shape. People are round
// (WorkerAvatar), so a list of both reads at a glance.

const HEX = 'M7 4h10l4.5 8-4.5 8H7L2.5 12z';

const EYES = 'M9 10v4M15 10v4';

export interface AiFaceSubject {
  name: string;
  avatarUrl?: string | null;
  avatarColor?: string | null;
  avatarIcon?: string | null;
  /** The preset it is, or stands in for: which job's character it has. */
  job?: string | null;
}

/** Pure. What a face needs of an Agent. */
export const faceOf = (ai: AiDefinition | null): AiFaceSubject => ({
  name: ai?.name ?? DEFAULT_AI_NAME, avatarUrl: ai?.avatarUrl, avatarIcon: ai?.avatarIcon,
  // The Agent as it came is drawn in the text's own colour, as its mark is everywhere.
  avatarColor: ai?.presetKey === 'clay' ? null : ai?.avatarColor,
  job: ai ? ai.presetKey ?? ai.basedOnPresetKey : 'clay',
});

/** Who a chat is with: one face, or the first two of several, overlapping. */
export function AiFaces({ ais, size }: { ais: readonly AiDefinition[]; size: number }) {
  if (ais.length < 2) return <AiFace {...faceOf(ais[0] ?? null)} size={size} />;
  const small = Math.round(size * 0.7);
  return (
    <span aria-hidden="true" className="relative block shrink-0" style={{ width: size, height: size }}>
      <span className="absolute left-0 top-0"><AiFace {...faceOf(ais[0])} size={small} /></span>
      <span className="absolute bottom-0 right-0"><AiFace {...faceOf(ais[1])} size={small} /></span>
    </span>
  );
}

/** Pure. What reads on a filled colour: white, or near-black on a light one. */
const inkOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 175 ? 'color-mix(in oklab, black 78%, transparent)' : 'white';
};

export function AiFace({ name, avatarUrl, avatarColor, avatarIcon, job, size }: AiFaceSubject & { size: number }) {
  if (avatarUrl) {
    return (
      <span aria-hidden="true" className="flex shrink-0" style={{ width: size, height: size }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={avatarUrl} alt="" className="size-full object-cover" style={{ clipPath: 'polygon(29% 17%, 71% 17%, 90% 50%, 71% 83%, 29% 83%, 10% 50%)', transform: 'scale(1.2)' }} />
      </span>
    );
  }
  const own = parseItemIcon(avatarIcon) ? avatarIcon : null;
  const shape = characterOf(avatarIcon) ?? (own ? null : characterOfJob(job));
  if (shape) return <CharacterFace shape={shape} color={avatarColor} size={size} />;
  const ink = avatarColor ? inkOn(avatarColor) : 'currentColor';
  return (
    <span aria-hidden="true" className="relative flex shrink-0 text-foreground" style={{ width: size, height: size }}>
      {/* Its own class and size: a menu row greys and shrinks the icons in it. */}
      <svg className="text-foreground" style={{ width: size, height: size }} viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={HEX} fill={avatarColor ?? 'none'} stroke={avatarColor ?? 'currentColor'} strokeWidth={avatarColor ? 2.4 : 2} />
        {own ? null : job === 'clay'
          ? <path d={EYES} transform="translate(12 12) scale(.52) translate(-12 -12)" stroke={ink} strokeWidth={size >= 28 ? 2.8 : 3.4} />
          : <text x="12" y="12.4" textAnchor="middle" dominantBaseline="central" fontSize="9.5" fontWeight="700" fill={ink}>{[...name.trim()][0] ?? '?'}</text>}
      </svg>
      {own && (
        <span className="absolute inset-0 flex items-center justify-center" style={{ color: ink }}>
          <ItemIcon icon={own} size={Math.round(size * 0.48)} />
        </span>
      )}
    </span>
  );
}
