// Writes the Security badge from check-security.yml's verdict output, the one
// line of JSON publish-badges.yml hands gen-badges as BADGE_SECURITY.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BADGE_DIR, type Badge, renderBadgeJson, renderBadgeSvg, securityBadgeFor } from './badge.mts';

/** Write `security.svg` + `security.json` into `outDir`; returns the badge. */
export function writeSecurityBadge({
  outDir = BADGE_DIR,
  label = 'Security',
  verdict,
}: {
  outDir?: string;
  label?: string;
  verdict: string;
}): Badge {
  // Parsed before anything touches the disk, so a bad verdict leaves no file.
  const badge = securityBadgeFor(verdict, label);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, 'security.svg'), renderBadgeSvg(badge));
  writeFileSync(path.join(outDir, 'security.json'), renderBadgeJson(badge));
  return badge;
}
