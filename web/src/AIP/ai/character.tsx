import { LABEL_PALETTE } from '@/Function/shared/labelColor';

// The character an Agent has for a face: one line drawn
// round a small body, with the two upright eyes of the Agent's own hexagon.
// It is kept as the Agent's icon, 'face:<shape>'; the line takes the Agent's
// colour, or the text's when it has none.

/** Each body on a 100-unit square: its outline, the height of its eyes,
 *  whether it stands on feet, and what is drawn on top of it. */
const SHAPES = {
  mochi: { d: 'M12 66C12 40 28 26 50 26S88 40 88 66C88 80 76 86 50 86S12 80 12 66z', eyes: 59 },
  bean: { d: 'M50 12C69 12 77 27 77 46V68C77 78 72 82 66 82H34C28 82 23 78 23 68V46C23 27 31 12 50 12z', eyes: 42, feet: true },
  round: { d: 'M50 18C72 18 83 34 83 52C83 72 70 82 50 82S17 72 17 52C17 34 28 18 50 18z', eyes: 47, feet: true },
  cat: { d: 'M17 64C15 48 16 32 19 21C20.5 15.5 25.5 15 29 19L37 28C45 26 55 26 63 28L71 19C74.5 15 79.5 15.5 81 21C84 32 85 48 83 64C82 76 75 82 66 82H34C25 82 18 76 17 64z', eyes: 53, feet: true },
  rabbit: { d: 'M21 62C21 51 25 45 31 41C27 30 25 8 34 7C42 6.5 44 24 45 36.5C48 36 52 36 55 36.5C56 24 58 6.5 66 7C75 8 73 30 69 41C75 45 79 51 79 62C79 76 73 82 64 82H36C27 82 21 76 21 62z', eyes: 60, feet: true },
  bear: { d: 'M18 60C18 49 20 41 24 35C16 30 16 17 27 16C33 15.5 37 19 39 24C46 22 54 22 61 24C63 19 67 15.5 73 16C84 17 84 30 76 35C80 41 82 49 82 60C82 75 76 82 65 82H35C24 82 18 75 18 60z', eyes: 52, feet: true },
  ghost: { d: 'M50 12C70 12 80 27 80 46V81C80 87 74 88 70 84C66 80 62 80 60 84C56 90 44 90 40 84C38 80 34 80 30 84C26 88 20 87 20 81V46C20 27 30 12 50 12z', eyes: 44 },
  sprout: { d: 'M50 36C72 36 84 47 84 62C84 77 72 86 50 86S16 77 16 62C16 47 28 36 50 36z', eyes: 61, top: 'M50 36V24M50 24C40 25 33 20 32 10C43 9 50 14 50 24C50 14 57 9 68 10C67 20 60 25 50 24' },
  signal: { d: 'M34 30H66C77 30 83 36 83 47V65C83 76 77 82 66 82H34C23 82 17 76 17 65V47C17 36 23 30 34 30z', eyes: 56, feet: true, top: 'M50 30V22M50 11V11.1' },
  cloud: { d: 'M30 84C17 84 9 75 9 64C9 54 16 46 26 45C28 30 38 21 51 21C64 21 73 29 76 42C86 44 92 53 92 63C92 75 84 84 71 84z', eyes: 61 },
  imp: { d: 'M50 28C55 28 60 29 64 30.5C68 27 71 21 72 14C80 20 82 30 78 40C82 46 84 52 84 58C84 74 72 82 50 82S16 74 16 58C16 52 18 46 22 40C18 30 20 20 28 14C29 21 32 27 36 30.5C40 29 45 28 50 28z', eyes: 55, feet: true },
  star: { d: 'M44 17C47 11 53 11 56 17L63 31C64 33 66 34 68 34.5L83 37C90 38 92 44 87 49L76 60C74.5 61.5 74 63 74.5 65L77 80C78 87 73 90 67 87L53 80C51 79 49 79 47 80L33 87C27 90 22 87 23 80L25.5 65C26 63 25.5 61.5 24 60L13 49C8 44 10 38 17 37L32 34.5C34 34 36 33 37 31z', eyes: 52 },
} satisfies Record<string, { d: string; eyes: number; feet?: boolean; top?: string }>;

export type CharacterShape = keyof typeof SHAPES;
export const CHARACTER_SHAPES = Object.keys(SHAPES) as CharacterShape[];

const PREFIX = 'face:';
export const characterIcon = (shape: CharacterShape): string => PREFIX + shape;

/** Pure. Reads a stored icon as a character; anything else is null. */
export function characterOf(icon: string | null | undefined): CharacterShape | null {
  return CHARACTER_SHAPES.find((shape) => icon === characterIcon(shape)) ?? null;
}

/** The character each Agent that comes ready for a job has, until a person
 *  gives it another look. Their colours are in the database. */
const OF_JOB: Record<string, CharacterShape> = {
  researcher: 'cat', organizer: 'bear', listener: 'rabbit', writer: 'ghost', analyst: 'signal',
};
export const characterOfJob = (job: string | null | undefined): CharacterShape | null => (job && Object.hasOwn(OF_JOB, job) ? OF_JOB[job] : null);

/** What a new Agent starts with, drawn by lot; `random` answers 0 up to 1. */
export function randomCharacter(random: () => number = Math.random): { icon: string; color: string } {
  const one = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  return { icon: characterIcon(one(CHARACTER_SHAPES)), color: one(LABEL_PALETTE.filter((c) => !c.key.endsWith('grey'))).hex };
}

export function CharacterFace({ shape, color, size }: { shape: CharacterShape; color?: string | null; size: number }) {
  const { d, eyes, feet, top }: { d: string; eyes: number; feet?: boolean; top?: string } = SHAPES[shape];
  return (
    <svg aria-hidden="true" className="shrink-0 text-foreground" style={{ width: size, height: size }} viewBox="0 0 100 100" fill="none"
      stroke={color ?? 'currentColor'} strokeWidth={size < 28 ? 8 : 6.5} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
      {top && <path d={top} />}
      {feet && <path d="M37 84V92M63 84V92" />}
      <path d={`M40 ${eyes - 5}v10M60 ${eyes - 5}v10`} />
    </svg>
  );
}
