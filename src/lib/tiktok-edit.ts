import type {
  DetectedProfileRegions,
  DetectedTextRegion,
  SocialPlatform,
} from '../types/social.ts';

export interface EditCandidate {
  region: DetectedTextRegion;
  text: string;
  role: 'handle' | 'display-name';
  /** True when using TikTok Following-list dual-line editing (separate font sizes & weights). */
  strictFollowingLine?: boolean;
  /** Optional non-overlapping vertical midpoint divider (normalized 0..1000) to avoid crossing into the sibling line. */
  guardTopNormY?: number;
  guardBottomNormY?: number;
  /** If true, this candidate is the sibling line in a 2-line Following row (allows wide horizontal room to Following button). */
  wideRowSpace?: boolean;
}

/**
 * Strips any leading '@' symbols so usernames render cleanly without '@' when original line omits it.
 */
export function stripAtPrefix(raw: string): string {
  return (raw || '').trim().replace(/^@+/, '');
}

/**
 * Returns true when a template/generation uses the dedicated TikTok Following-list mode
 * that replaces BOTH text fields in the first profile row (bold display name + regular username)
 * while preserving each field's own original font size, weight, and spacing.
 * Strictly isolated to TikTok so Instagram and other platforms are never affected.
 */
export function isTikTokFollowingMode(
  regions: DetectedProfileRegions | null | undefined,
  platform?: SocialPlatform | null
): boolean {
  if (!regions) return false;
  if (platform && platform !== 'TikTok') {
    return false;
  }
  if (regions.editingMode === 'tiktok-following-display-name' && Boolean(regions.displayNameRegion)) {
    return true;
  }
  if (
    platform === 'TikTok' &&
    regions.editingMode !== 'default' &&
    regions.displayNameRegion &&
    regions.handleRegion &&
    regions.profileCount >= 2 &&
    regions.displayNameRegion.ymin < regions.handleRegion.ymin
  ) {
    const gap = regions.handleRegion.ymin - regions.displayNameRegion.ymax;
    const xDiff = Math.abs(regions.displayNameRegion.xmin - regions.handleRegion.xmin);
    if (gap >= -8 && gap <= 48 && xDiff <= 85) {
      return true;
    }
  }
  return false;
}

/**
 * Computes an accurate font size from the original text's measured pixel ink height
 * based on whether the original string had ascenders/caps and/or descenders.
 */
export function estimateFontSizeFromInkHeight(
  inkHeightPx: number,
  originalText: string,
  boxHeightPx: number
): number {
  const safeInkH = Math.max(8, inkHeightPx);
  const text = (originalText || '').trim();
  const hasCapsOrAsc = /[A-Z0-9bdfhklt@#]/.test(text);
  const hasDesc = /[gjpqy_]/.test(text);

  let ratio = 0.76; // default sans-serif cap+lowercase height ratio
  if (text.length === 0) {
    ratio = 0.80;
  } else if (hasCapsOrAsc && hasDesc) {
    ratio = 0.94;
  } else if (hasCapsOrAsc || hasDesc) {
    ratio = 0.74;
  } else {
    ratio = 0.56; // lowercase x-height only (e.g. "acemnorsuvwxz")
  }

  const estimated = Math.round(safeInkH / ratio);
  const minReasonable = Math.max(11, Math.round(boxHeightPx * 0.75));
  const maxReasonable = Math.round(Math.max(boxHeightPx * 1.48, estimated));
  return Math.max(minReasonable, Math.min(maxReasonable, estimated));
}

/**
 * Builds the exact list of text regions to edit.
 * Shared by both the browser Canvas renderer and the server Sharp renderer so
 * both paths enforce identical rules and typography parity.
 */
export function resolveEditCandidates(options: {
  regions: DetectedProfileRegions;
  platform?: SocialPlatform | null;
  username: string;
  handle: string;
  displayName: string;
}): {
  mode: 'tiktok-following-display-name' | 'default';
  candidates: EditCandidate[];
  effectiveDisplayName: string;
} {
  const { regions, platform, username, handle, displayName } = options;
  const bareUsername = stripAtPrefix(username || handle);
  const formattedHandle = `@${bareUsername}`;

  if (isTikTokFollowingMode(regions, platform) && regions.displayNameRegion) {
    const top = regions.displayNameRegion;
    const bottom = regions.handleRegion;

    // Preserve vertical non-overlapping boundary strictly at the midpoint between line 1 and line 2
    const hasDistinctPair = Boolean(bottom && bottom.ymin > top.ymin + 4);
    const midpointNormY = hasDistinctPair
      ? (Math.min(top.ymax, bottom.ymin) + Math.max(top.ymax, bottom.ymin)) / 2
      : undefined;

    const candidates: EditCandidate[] = [];

    if (top.enabled !== false) {
      candidates.push({
        region: {
          ...top,
          hasAtPrefix: Boolean(top.hasAtPrefix || top.originalText?.trim().startsWith('@')),
          fontWeight: top.fontWeight === 'normal' ? 'bold' : top.fontWeight,
        },
        text: top.hasAtPrefix || top.originalText?.trim().startsWith('@') ? formattedHandle : bareUsername,
        role: 'display-name',
        strictFollowingLine: true,
        guardBottomNormY: midpointNormY,
        wideRowSpace: true,
      });
    }

    if (bottom && bottom.enabled !== false) {
      const keepAt = Boolean(bottom.hasAtPrefix || bottom.originalText?.trim().startsWith('@'));
      candidates.push({
        region: {
          ...bottom,
          hasAtPrefix: keepAt,
          fontWeight: 'normal', // STRICT: regular font weight for line 2 username
        },
        text: keepAt ? formattedHandle : bareUsername,
        role: 'handle',
        strictFollowingLine: true,
        guardTopNormY: midpointNormY,
        wideRowSpace: true,
      });
    }

    return {
      mode: 'tiktok-following-display-name',
      effectiveDisplayName: bareUsername,
      candidates,
    };
  }

  const candidates: EditCandidate[] = [];
  if (regions.handleRegion?.enabled) {
    const r = regions.handleRegion;
    candidates.push({
      region: r,
      text: r.hasAtPrefix ? formattedHandle : bareUsername,
      role: 'handle',
    });
  }
  if (regions.displayNameRegion?.enabled) {
    const r = regions.displayNameRegion;
    candidates.push({
      region: r,
      text: r.hasAtPrefix ? formattedHandle : displayName || bareUsername,
      role: 'display-name',
    });
  }

  return {
    mode: 'default',
    effectiveDisplayName: displayName || bareUsername,
    candidates,
  };
}
