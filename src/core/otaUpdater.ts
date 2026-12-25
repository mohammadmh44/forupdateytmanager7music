export interface OtaSourceCandidate {
  kind: 'content' | 'release';
  branch: string;
  path: string;
  label: string;
}

export interface OtaValidationResult {
  ok: boolean;
  reason?: string;
  sha?: string;
}

export interface OtaBootDecisionParams {
  protocol: string;
  search: string;
  hash: string;
  currentBootedSha: string;
  cachedSha: string;
  cachedInstalledOn: string;
  currentOrigin: string;
  fileBuildSha: string;
  autoBootEnabled: boolean;
}

export function parseGhRepoSpec(raw: string): string | null {
  let s = String(raw || '').trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\/(?:www\.)?github\.com\//i, '');
  s = s.replace(/^github\.com\//i, '');
  s = s.replace(/\/+$/, '');
  s = s.replace(/\.git$/i, '');
  s = s.replace(/\/+$/, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1];
  const valid = /^[A-Za-z0-9_.-]+$/;
  if (!valid.test(owner) || !valid.test(repo)) return null;
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;
  return `${owner}/${repo}`;
}

export function validateGhBranch(raw: string): string | null {
  const b = String(raw || '').trim() || 'main';
  if (b.length > 100) return null;
  if (!/^[A-Za-z0-9._\-/]+$/.test(b)) return null;
  if (b.includes('..') || b.startsWith('/') || b.endsWith('/')) return null;
  return b;
}

export function buildGhOtaSources(repo: string, branch: string): OtaSourceCandidate[] {
  const safeRepo = parseGhRepoSpec(repo);
  const safeBranch = validateGhBranch(branch);
  if (!safeRepo || !safeBranch) return [];

  const list: OtaSourceCandidate[] = [
    {
      kind: 'content',
      branch: 'offline-build',
      path: 'index.html',
      label: 'offline-build/index.html',
    },
    {
      kind: 'content',
      branch: 'offline-build',
      path: 'YouTube-Manager-Offline.html',
      label: 'offline-build/YouTube-Manager-Offline.html',
    },
  ];

  if (safeBranch !== 'offline-build') {
    list.push(
      {
        kind: 'content',
        branch: safeBranch,
        path: 'dist/index.html',
        label: `${safeBranch}/dist/index.html`,
      },
      {
        kind: 'content',
        branch: safeBranch,
        path: 'YouTube-Manager-Offline.html',
        label: `${safeBranch}/YouTube-Manager-Offline.html`,
      },
      {
        kind: 'content',
        branch: safeBranch,
        path: 'index.html',
        label: `${safeBranch}/index.html`,
      }
    );
  }

  list.push({
    kind: 'release',
    branch: 'latest',
    path: 'index.html',
    label: 'Release/index.html',
  });

  return list;
}

export function extractOtaBuildShaFromHtml(html: string): string {
  const m = String(html || '').match(
    /<meta\s+[^>]*name=["']ym-build-sha["'][^>]*content=["']([A-Za-z0-9._-]{4,64})["'][^>]*>/i
  );
  if (m) return m[1];
  const m2 = String(html || '').match(
    /<meta\s+[^>]*content=["']([A-Za-z0-9._-]{4,64})["'][^>]*name=["']ym-build-sha["'][^>]*>/i
  );
  return m2 ? m2[1] : '';
}

export function isValidBundledAppHtml(
  html: string,
  minInlineScriptBytes = 1000
): OtaValidationResult {
  const text = String(html || '');
  if (!/<!doctype\s+html/i.test(text.slice(0, 500))) {
    return { ok: false, reason: 'فایل دریافتی یک سند HTML معتبر نیست.' };
  }
  if (!/id=["']root["']/i.test(text)) {
    return { ok: false, reason: 'المنت اصلی برنامه (root) در فایل پیدا نشد.' };
  }
  if (/<script[^>]+src=["']\.?\/src\/main\.tsx["']/i.test(text)) {
    return {
      ok: false,
      reason: 'این فایل کد خام Vite است و هنوز بیلد آفلاین نشده است.',
    };
  }
  const scripts = [...text.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  const maxScriptLen = scripts.reduce((max, m) => Math.max(max, m[1].length), 0);
  if (maxScriptLen < minInlineScriptBytes) {
    return {
      ok: false,
      reason: 'بسته جاوااسکریپت برنامه داخل فایل HTML یافت نشد.',
    };
  }
  return { ok: true, sha: extractOtaBuildShaFromHtml(text) };
}

export function compareOtaUpdate(currentSha: string, latestSha: string): boolean {
  const cur = String(currentSha || '').trim().toLowerCase();
  const lat = String(latestSha || '').trim().toLowerCase();
  if (!lat) return false;
  if (!cur) return true;
  if (cur === lat) return false;
  if (cur.length >= 7 && lat.startsWith(cur)) return false;
  if (lat.length >= 7 && cur.startsWith(lat)) return false;
  return true;
}

export function injectOtaBootGuard(html: string, sha: string): string {
  const safeSha = String(sha || '').trim();
  const guardScript = `<script>window.__YM_OTA_BOOTED__=${JSON.stringify(safeSha)};</script>`;
  const metaTag = safeSha
    ? `<meta name="ym-build-sha" content="${safeSha.replace(/[^A-Za-z0-9._-]/g, '')}" />`
    : '';
  let out = String(html || '');
  out = out.replace(/<meta\s+[^>]*name=["']ym-build-sha["'][^>]*>\s*/gi, '');
  out = out.replace(/<script>window\.__YM_OTA_BOOTED__=[^<]*<\/script>\s*/gi, '');
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, m => `${m}\n${metaTag}\n${guardScript}\n`);
  } else {
    out = `${metaTag}\n${guardScript}\n${out}`;
  }
  return out;
}

export function shouldBootCachedOta(params: OtaBootDecisionParams): boolean {
  const search = String(params.search || '').toLowerCase();
  const hash = String(params.hash || '').toLowerCase();
  if (search.includes('safe=1') || hash.includes('no-ota')) return false;

  const cachedSha = String(params.cachedSha || '').trim();
  if (!cachedSha) return false;

  const bootedSha = String(params.currentBootedSha || '').trim();
  if (bootedSha && !compareOtaUpdate(bootedSha, cachedSha)) return false;

  const fileSha = String(params.fileBuildSha || '').trim();
  if (fileSha && !compareOtaUpdate(fileSha, cachedSha)) return false;

  if (params.protocol === 'file:') {
    return true;
  }

  return Boolean(
    params.autoBootEnabled &&
      params.cachedInstalledOn &&
      params.currentOrigin &&
      params.cachedInstalledOn === params.currentOrigin
  );
}
