import type { ParsedSocialUrl, SocialPlatform } from '../types/social.ts';

const INSTAGRAM_RESERVED = new Set([
  'p',
  'reel',
  'reels',
  'stories',
  'explore',
  'accounts',
  'direct',
  'tv',
  'directory',
  'about',
  'developer',
  'legal',
  'privacy',
  'terms',
  'ar',
  's',
]);

const X_RESERVED = new Set([
  'home',
  'explore',
  'notifications',
  'messages',
  'search',
  'i',
  'intent',
  'settings',
  'hashtag',
  'compose',
  'login',
  'signup',
  'tos',
  'privacy',
  'share',
]);

const FACEBOOK_RESERVED = new Set([
  'watch',
  'share',
  'groups',
  'marketplace',
  'events',
  'photo',
  'photo.php',
  'story.php',
  'permalink.php',
  'video.php',
  'reel',
  'reels',
  'login',
  'recover',
  'help',
  'privacy',
  'policies',
  'settings',
  'gaming',
  'pages',
  'sharer',
  'sharer.php',
]);

const YOUTUBE_RESERVED = new Set([
  'watch',
  'shorts',
  'playlist',
  'results',
  'feed',
  'channel',
  'embed',
  'live',
  'premium',
  'music',
  'gaming',
  'account',
]);

function normalizeRawUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

function cleanHandleToken(raw: string): string {
  return decodeURIComponent(raw)
    .trim()
    .replace(/^@+/, '')
    .replace(/\/+$/, '')
    .replace(/[^\w.\-]/g, '');
}

function buildDisplayName(username: string): string {
  const cleaned = username.replace(/[._\-]+/g, ' ').trim();
  if (!cleaned) return username;
  return cleaned;
}

function fail(raw: string, platform: SocialPlatform | null, reason: string): ParsedSocialUrl {
  return {
    valid: false,
    normalizedUrl: raw,
    platform,
    username: null,
    handle: null,
    displayName: '',
    reason,
  };
}

export function parseSocialUrl(input: string): ParsedSocialUrl {
  const raw = (input || '').trim();
  if (!raw) {
    return fail('', null, 'Paste a social media profile or video URL to continue.');
  }

  const normalized = normalizeRawUrl(raw);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return fail(raw, null, 'That does not look like a valid URL. Include the full domain, for example https://www.tiktok.com/@username.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return fail(raw, null, 'Only http:// and https:// links are supported.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^(www|m|mobile|web)\./, '');
  const segments = parsed.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  // TikTok
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') {
      return fail(
        parsed.toString(),
        'TikTok',
        'Shortened vm.tiktok.com links do not contain the username in the URL. Open the link and paste the full tiktok.com/@username URL.'
      );
    }
    const atSeg = segments.find((s) => s.startsWith('@'));
    if (atSeg) {
      const username = cleanHandleToken(atSeg);
      if (username) {
        return {
          valid: true,
          normalizedUrl: parsed.toString(),
          platform: 'TikTok',
          username,
          handle: `@${username}`,
          displayName: buildDisplayName(username),
        };
      }
    }
    return fail(
      parsed.toString(),
      'TikTok',
      'No @username found in this TikTok link. Paste a link like https://www.tiktok.com/@offsfard/video/...'
    );
  }

  // Instagram
  if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    const first = segments[0]?.toLowerCase() ?? '';
    if (!first || INSTAGRAM_RESERVED.has(first)) {
      return fail(
        parsed.toString(),
        'Instagram',
        'This Instagram link points to a post, reel, or system page without a username. Paste a profile URL like https://www.instagram.com/username/.'
      );
    }
    const username = cleanHandleToken(segments[0]);
    if (!username) {
      return fail(parsed.toString(), 'Instagram', 'Could not extract a valid Instagram username.');
    }
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      platform: 'Instagram',
      username,
      handle: `@${username}`,
      displayName: buildDisplayName(username),
    };
  }

  // X (Twitter)
  if (
    host === 'x.com' ||
    host.endsWith('.x.com') ||
    host === 'twitter.com' ||
    host.endsWith('.twitter.com')
  ) {
    const first = segments[0]?.toLowerCase() ?? '';
    if (!first || X_RESERVED.has(first)) {
      return fail(
        parsed.toString(),
        'X (Twitter)',
        'No username found in this X / Twitter link. Paste a profile or status URL like https://x.com/username/status/...'
      );
    }
    const username = cleanHandleToken(segments[0]);
    if (!username) {
      return fail(parsed.toString(), 'X (Twitter)', 'Could not extract a valid X username.');
    }
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      platform: 'X (Twitter)',
      username,
      handle: `@${username}`,
      displayName: buildDisplayName(username),
    };
  }

  // Facebook
  if (
    host === 'facebook.com' ||
    host.endsWith('.facebook.com') ||
    host === 'fb.com' ||
    host.endsWith('.fb.com')
  ) {
    const first = segments[0]?.toLowerCase() ?? '';
    if (first === 'profile.php') {
      const id = parsed.searchParams.get('id')?.replace(/[^\w.\-]/g, '') || '';
      if (id) {
        return {
          valid: true,
          normalizedUrl: parsed.toString(),
          platform: 'Facebook',
          username: id,
          handle: `@${id}`,
          displayName: `ID ${id}`,
        };
      }
    }
    if (!first || FACEBOOK_RESERVED.has(first)) {
      return fail(
        parsed.toString(),
        'Facebook',
        'No username found in this Facebook URL. Paste a profile or page link like https://www.facebook.com/username.'
      );
    }
    const username = cleanHandleToken(segments[0]);
    if (!username) {
      return fail(parsed.toString(), 'Facebook', 'Could not extract a valid Facebook username.');
    }
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      platform: 'Facebook',
      username,
      handle: `@${username}`,
      displayName: buildDisplayName(username),
    };
  }

  // LinkedIn
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
    const section = segments[0]?.toLowerCase() ?? '';
    const candidate = segments[1] ?? '';
    if ((section === 'in' || section === 'company' || section === 'school') && candidate) {
      const username = cleanHandleToken(candidate);
      if (username) {
        return {
          valid: true,
          normalizedUrl: parsed.toString(),
          platform: 'LinkedIn',
          username,
          handle: `@${username}`,
          displayName: buildDisplayName(username)
            .split(' ')
            .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
            .join(' '),
        };
      }
    }
    return fail(
      parsed.toString(),
      'LinkedIn',
      'Paste a LinkedIn profile or company URL like https://www.linkedin.com/in/username.'
    );
  }

  // YouTube
  if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
    if (host === 'youtu.be') {
      return fail(
        parsed.toString(),
        'YouTube',
        'Short youtu.be links do not include the channel handle. Paste a channel link like https://www.youtube.com/@handle.'
      );
    }
    const atSeg = segments.find((s) => s.startsWith('@'));
    if (atSeg) {
      const username = cleanHandleToken(atSeg);
      if (username) {
        return {
          valid: true,
          normalizedUrl: parsed.toString(),
          platform: 'YouTube',
          username,
          handle: `@${username}`,
          displayName: buildDisplayName(username),
        };
      }
    }
    const first = segments[0]?.toLowerCase() ?? '';
    if ((first === 'c' || first === 'user') && segments[1]) {
      const username = cleanHandleToken(segments[1]);
      if (username) {
        return {
          valid: true,
          normalizedUrl: parsed.toString(),
          platform: 'YouTube',
          username,
          handle: `@${username}`,
          displayName: buildDisplayName(username),
        };
      }
    }
    if (YOUTUBE_RESERVED.has(first) || !first) {
      return fail(
        parsed.toString(),
        'YouTube',
        'This YouTube link does not contain a channel @handle. Paste a channel link like https://www.youtube.com/@username.'
      );
    }
    const username = cleanHandleToken(segments[0]);
    if (username) {
      return {
        valid: true,
        normalizedUrl: parsed.toString(),
        platform: 'YouTube',
        username,
        handle: `@${username}`,
        displayName: buildDisplayName(username),
      };
    }
    return fail(parsed.toString(), 'YouTube', 'Could not extract a YouTube handle from that URL.');
  }

  // Snapchat
  if (host === 'snapchat.com' || host.endsWith('.snapchat.com')) {
    const first = segments[0]?.toLowerCase() ?? '';
    if (first === 'add' && segments[1]) {
      const username = cleanHandleToken(segments[1]);
      if (username) {
        return {
          valid: true,
          normalizedUrl: parsed.toString(),
          platform: 'Snapchat',
          username,
          handle: `@${username}`,
          displayName: buildDisplayName(username),
        };
      }
    }
    const atSeg = segments.find((s) => s.startsWith('@'));
    if (atSeg) {
      const username = cleanHandleToken(atSeg);
      if (username) {
        return {
          valid: true,
          normalizedUrl: parsed.toString(),
          platform: 'Snapchat',
          username,
          handle: `@${username}`,
          displayName: buildDisplayName(username),
        };
      }
    }
    return fail(
      parsed.toString(),
      'Snapchat',
      'Paste a Snapchat link like https://www.snapchat.com/add/username.'
    );
  }

  // Generic "Other" platform support for URLs containing an @handle segment
  const genericAt = segments.find((s) => s.startsWith('@') && s.length > 1);
  if (genericAt) {
    const username = cleanHandleToken(genericAt);
    if (username) {
      return {
        valid: true,
        normalizedUrl: parsed.toString(),
        platform: 'Other',
        username,
        handle: `@${username}`,
        displayName: buildDisplayName(username),
      };
    }
  }

  return fail(
    parsed.toString(),
    null,
    'Unsupported social media URL. Supported platforms: TikTok, Instagram, Facebook, LinkedIn, X (Twitter), YouTube, Snapchat, or any URL containing @username.'
  );
}
