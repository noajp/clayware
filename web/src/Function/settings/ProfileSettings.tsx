'use client';

import { useEffect, useRef, useState } from 'react';
import { Textarea } from '@/ui/textarea';
import { useAuthContext } from '@/providers/AuthProvider';
import { supabase } from '@/lib/supabase';
import { SettingField, SettingRow, SettingsIsland } from './SettingsControls';
import { InlineInput } from '@/Function/shared/InlineField';
import { SpaceMark } from '@/Function/space/SpaceSwitcher';
import { useActivitySpaces } from '@/hooks/useSupabase';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { MyInvitations } from '@/Function/membership/MyInvitations';
import { Button } from '@/ui/button';

function initialsFor(name: string | null | undefined, fallback: string): string {
  const source = (name && name.trim()) || fallback;
  return source
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('') || '?';
}

// ── Spaces (read-only) ───────────────────────────────────────────────────
// Where the account reaches as a member. Joining and leaving stay with the
// invitation and the Space's own settings.
function SpaceMembershipsSection() {
  const { t } = useI18n();
  const { data: spaces, loading, error } = useActivitySpaces();
  return (
    <SettingsIsland title={t('Spaces')} description={t('Spaces you’re a member of.')}>
      <div className="px-5 py-2">
        {error ? (
          <div className="py-3 text-[13px] text-destructive">{t('Couldn’t load your Spaces. Reload the page to try again.')}</div>
        ) : loading ? (
          <div className="py-3 text-[13px] text-muted-foreground">{t('Loading…')}</div>
        ) : spaces.length === 0 ? (
          <div className="py-3 text-[13px] text-muted-foreground">{t('You’re not a member of any Space yet.')}</div>
        ) : (
          spaces.map((s) => (
            <div key={s.id} className="flex items-center gap-2.5 py-1.5">
              <SpaceMark space={s} size={20} />
              <span className="min-w-0 truncate text-[13px] text-foreground">{s.name}</span>
            </div>
          ))
        )}
      </div>
    </SettingsIsland>
  );
}

// ── Invitations ──────────────────────────────────────────────────────────
// Spaces and Objects someone invited you to. You become a member
// only when you accept (ADR 0029); the same invitation is in your Inbox.
function InvitationsSection() {
  const { t } = useI18n();
  return (
    <SettingsIsland title={t('Invitations')} description={t('You join a Space or Object only when you accept its invitation.')}>
      <MyInvitations emptyText={t('No pending invitations.')} />
    </SettingsIsland>
  );
}

export function ProfileSettings() {
  const { user, profile, updateProfile } = useAuthContext();
  const { t } = useI18n();
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Upload picked image to the public `avatars` bucket under <uid>/<ts>.<ext>
  // and auto-persist to profile + worker rows immediately — an avatar has no
  // separate draft state, unlike display_name below. Save button remains
  // for display_name only.
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    if (file.size > 5 * 1024 * 1024) {
      setError(t('Image must be smaller than 5MB'));
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
      const path = `${user.id}/${Date.now()}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(path, file, { upsert: true, contentType: file.type });
      if (uploadError) throw uploadError;
      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
      // Cache-bust so the new image shows immediately even if the path-by-
      // timestamp wasn't unique (e.g. double-click).
      const url = `${pub.publicUrl}?t=${Date.now()}`;
      setAvatarUrl(url);
      await updateProfile({ avatar_url: url });
      setSavedAt(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Upload failed'));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveAvatar = async () => {
    if (!user) return;
    setUploading(true);
    setError(null);
    try {
      setAvatarUrl('');
      await updateProfile({ avatar_url: null });
      setSavedAt(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to remove avatar'));
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => {
    setDisplayName(profile?.display_name ?? '');
    setAvatarUrl(profile?.avatar_url ?? '');
    setBio(profile?.bio ?? '');
  }, [profile?.display_name, profile?.avatar_url, profile?.bio]);

  const dirty =
    displayName !== (profile?.display_name ?? '') ||
    avatarUrl !== (profile?.avatar_url ?? '') ||
    bio !== (profile?.bio ?? '');

  const handleSave = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    setError(null);
    try {
      await updateProfile({
        display_name: displayName.trim() || null,
        avatar_url: avatarUrl.trim() || null,
        bio: bio.trim() || null,
      });
      setSavedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Failed to save'));
    } finally {
      setSaving(false);
    }
  };

  const initials = initialsFor(displayName || profile?.display_name, user?.email ?? '');

  return (
    <div className="space-y-10">
      <SettingsIsland title={t('Profile')} description={t('How your name and avatar appear across Clayware.')}>
        <div className="px-5 py-4 flex items-center gap-4">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            title={t('Click to upload a new photo')}
            aria-label={t('Click to upload a new photo')}
            className="w-14 h-14 rounded-full bg-muted flex items-center justify-center text-foreground/70 font-semibold text-[15px] overflow-hidden ring-1 ring-border/70 hover:ring-foreground/40 transition-shadow disabled:opacity-60 shrink-0"
          >
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
            ) : (
              initials
            )}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/jpg,image/webp,image/gif"
            onChange={handleFileSelect}
            className="hidden"
          />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-foreground truncate">
              {displayName || profile?.display_name || user?.email?.split('@')[0] || t('You')}
            </div>
            <div className="text-[12px] text-muted-foreground truncate">{user?.email}</div>
            <div className="mt-2 flex items-center gap-2">
              <Button type="button" variant="secondary" size="xs" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
                {uploading ? t('Uploading…') : t('Upload photo')}
              </Button>
              {avatarUrl && (
                <Button type="button" variant="ghost" size="xs" onClick={handleRemoveAvatar} disabled={uploading}>
                  {t('Remove')}
                </Button>
              )}
            </div>
          </div>
        </div>

        <SettingRow label={t('Display name')} desc={t('Used in @-mentions, comments, and assignments.')}>
          <InlineInput
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t('Your name')}
            aria-label={t('Display name')}
            className="w-56"
          />
        </SettingRow>
        <SettingField label={t('Bio')} hint={t('A short introduction shown on your Profile page.')}>
          <Textarea
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder={t('What you work on, what you care about…')}
            rows={3}
            maxLength={280}
          />
        </SettingField>
        <div className="flex items-center justify-end gap-3 px-5 py-3.5">
          {error && <span className="text-[12px] text-[var(--status-danger)]">{error}</span>}
          {savedAt && !dirty && !error && (
            <span className="text-[12px] text-muted-foreground">{t('Saved.')}</span>
          )}
          <Button variant="primary" onClick={handleSave} disabled={!dirty || saving}>
            {saving ? t('Saving…') : t('Save changes')}
          </Button>
        </div>
      </SettingsIsland>

      <InvitationsSection />

      <SpaceMembershipsSection />
    </div>
  );
}
