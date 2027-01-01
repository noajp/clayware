'use client';

import { Pencil } from '@/ui/icons';
import { Input } from '@/ui/input';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { IconPanel, IconPicker } from '@/Function/shared/itemIcon/IconPicker';
import { ITEM_COLORS, itemColor } from '@/Function/shared/itemIcon/itemIconValue';
import { uploadAiAvatar, type AiDraft } from './aiCreatorData';
import type { AiDefinition } from './aiCreatorModel';
import { AiFace, faceOf } from './AiFace';
import { CHARACTER_SHAPES, CharacterFace, characterIcon, characterOf, characterOfJob } from './character';

type Look = Pick<AiDraft, 'name' | 'avatarIcon' | 'avatarColor' | 'avatarUrl'>;
interface LookProps { editing: AiDefinition | null; look: Look; onChange: (next: Partial<Look>) => void }

/** What an Agent is likely to be given, before the whole set. */
const SUGGESTED = [
  'rocket', 'brain', 'zap', 'flame', 'sparkles', 'crown', 'gem', 'target', 'compass', 'telescope',
  'atom', 'orbit', 'shield', 'swords', 'bird', 'cat', 'dog', 'rabbit', 'fish', 'ghost',
  'glasses', 'scale', 'microscope', 'calculator', 'chart-line', 'megaphone', 'palette', 'feather', 'key', 'anchor',
];

const CHARACTERS = CHARACTER_SHAPES.map((shape) => ({
  icon: characterIcon(shape),
  draw: (color: string | null, size: number) => <CharacterFace shape={shape} color={color} size={size} />,
}));

/** The face being edited, at any size. */
export function DraftFace({ editing, look, size }: { editing: AiDefinition | null; look: Look; size: number }) {
  return (
    <AiFace job={editing ? faceOf(editing).job : null} name={look.name || '?'}
      avatarIcon={look.avatarIcon} avatarUrl={look.avatarUrl} avatarColor={look.avatarColor} size={size} />
  );
}

/** The icon picker as an Agent uses it: one's own drawing or picture first. */
function usePicker({ editing, look, onChange }: LookProps) {
  const { t } = useI18n();
  const ofJob = characterOfJob(editing && faceOf(editing).job);
  const icon = look.avatarIcon ?? (ofJob && !look.avatarUrl ? characterIcon(ofJob) : null);
  return {
    first: 'custom' as const,
    // The Agent everyone starts with keeps its own face.
    characters: editing?.presetKey === 'clay' ? undefined : CHARACTERS,
    roomy: true,
    suggested: SUGGESTED,
    value: { icon, color: ITEM_COLORS.find((c) => c.hex.toLowerCase() === look.avatarColor?.toLowerCase())?.key ?? look.avatarColor },
    onChange: (next: { icon: string | null; color: string | null }) => onChange({ avatarIcon: next.icon, avatarColor: itemColor(next.color), avatarUrl: null }),
    onPicture: async (file: File) => {
      if (file.size > 5 * 1024 * 1024) throw new Error(t('Image must be smaller than 5MB'));
      onChange({ avatarUrl: await uploadAiAvatar(file) });
    },
    defaultIcon: <DraftFace editing={editing} look={{ ...look, avatarIcon: characterOf(icon) ? icon : null, avatarUrl: null, avatarColor: null }} size={20} />,
  };
}

/** The picker standing open, for the sheet that is about the look alone. */
export function AiLookPanel({ tabsClassName, ...props }: LookProps & { tabsClassName: string }) {
  return <IconPanel {...usePicker(props)} bodyClassName="min-h-0 flex-1" tabsClassName={tabsClassName} />;
}

/** The face and the name on one line, for the whole editor: pressing the face
 *  opens the picker. Nothing is saved here. */
export function AiLookFields(props: LookProps) {
  const { t } = useI18n();
  const { look, onChange } = props;
  return (
    <div className="flex items-center gap-4">
      <IconPicker {...usePicker(props)} inDialog>
        <button type="button" aria-label={t('Change icon')} title={t('Change icon')}
          className="group/face relative flex shrink-0 rounded-2xl p-1 transition-colors hover:bg-[var(--surface-strong)] data-[state=open]:bg-[var(--surface-strong)]">
          <DraftFace {...props} size={56} />
          <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 flex size-6 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--surface-raised)] text-muted-foreground group-hover/face:text-foreground">
            <Pencil size={11} />
          </span>
        </button>
      </IconPicker>
      <Input value={look.name} maxLength={80} placeholder={t('Name')} aria-label={t('Name')} className="h-10 min-w-0 flex-1 text-[15px] font-medium"
        onChange={(e) => onChange({ name: e.target.value })} />
    </div>
  );
}
