'use client';

import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useSpaceRole } from '@/Function/space/data';
import { useAuthContext } from '@/providers/AuthProvider';
import { ApprovalModeSection } from '@/AIP/connectors/ApprovalModeSection';
import { HeartbeatSettings } from './HeartbeatSettings';
import { SpaceMemorySettings } from './MemorySettings';

// Action's own page: how the Agent works in this Space — when it wakes by
// itself, what it remembers, and which of its moves wait for a person.
// Only the Space's owners change them; the others read them.
export function ClaySettings() {
  const { user } = useAuthContext();
  const spaceId = useActiveSpaceId();
  const isOwner = useSpaceRole(spaceId) === 'owner';
  if (!spaceId) return null;
  return (
    <div className="space-y-10">
      <HeartbeatSettings spaceId={spaceId} isOwner={isOwner} />
      <SpaceMemorySettings spaceId={spaceId} isOwner={isOwner} userId={user?.id ?? null} />
      <ApprovalModeSection spaceId={spaceId} isOwner={isOwner} />
    </div>
  );
}
