import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import type { ChatThread } from '@/hooks/chatData';
import { otherOf } from './chatModel';

/** A person's picture, or two of a group's people, one over the other. */
export function ThreadFace({ thread, me, size }: { thread: Pick<ChatThread, 'kind' | 'members'>; me: string | null; size: number }) {
  const face = (m: ChatThread['members'][number] | null) => (m ? { name: m.name, avatar_url: m.avatar_url } : null);
  if (thread.kind === 'direct') return <WorkerAvatar worker={face(otherOf(thread, me))} size={size} />;
  const [a, b] = [...thread.members.filter((m) => m.user_id !== me), ...thread.members.filter((m) => m.user_id === me)];
  const small = Math.round(size * 0.68);
  return (
    <span aria-hidden="true" className="relative block shrink-0" style={{ width: size, height: size }}>
      <span className="absolute right-0 top-0 flex"><WorkerAvatar worker={face(b ?? a)} size={small} /></span>
      <span className="absolute bottom-0 left-0 flex rounded-full ring-2 ring-card"><WorkerAvatar worker={face(a)} size={small} /></span>
    </span>
  );
}
