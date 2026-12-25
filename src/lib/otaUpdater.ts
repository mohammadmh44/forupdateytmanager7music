import {
  buildGhOtaSources,
  compareOtaUpdate,
  extractOtaBuildShaFromHtml,
  injectOtaBootGuard,
  isValidBundledAppHtml,
  parseGhRepoSpec,
  validateGhBranch,
  type OtaSourceCandidate,
} from '../core/otaUpdater';

const OTA_DB_NAME = 'ym_ota';
const OTA_STORE_NAME = 'bundle';
const OTA_ACTIVE_KEY = 'active';

export const OTA_REPO_KEY = 'ymUpdaterRepo';
export const OTA_BRANCH_KEY = 'ymUpdaterBranch';
export const OTA_TOKEN_KEY = 'ymUpdaterToken';
export const OTA_AUTO_CHECK_KEY = 'ymUpdaterAutoCheck';
export const OTA_META_KEY = 'ymOtaMeta';

export interface OtaConfig {
  repo: string;
  branch: string;
  token: string;
  autoCheck: boolean;
}

export interface OtaMeta {
  sha: string;
  repo: string;
  branch: string;
  updatedAt: string;
  message: string;
  source: string;
  installedOn: string;
  sizeBytes: number;
}

export interface OtaCachedRecord extends OtaMeta {
  html: string;
}

export interface OtaCheckResult {
  repo: string;
  branch: string;
  currentSha: string;
  latestSha: string;
  latestMessage: string;
  latestDate: string;
  author: string;
  updateAvailable: boolean;
  hasPrebuiltHtml: boolean;
  sourceLabel: string;
  sourceCandidate?: OtaSourceCandidate;
}

declare global {
  interface Window {
    __YM_OTA_BOOTED__?: string;
  }
}

export function loadOtaConfig(): OtaConfig {
  try {
    return {
      repo: localStorage.getItem(OTA_REPO_KEY) || '',
      branch: localStorage.getItem(OTA_BRANCH_KEY) || 'main',
      token: localStorage.getItem(OTA_TOKEN_KEY) || '',
      autoCheck: localStorage.getItem(OTA_AUTO_CHECK_KEY) === 'true',
    };
  } catch {
    return { repo: '', branch: 'main', token: '', autoCheck: false };
  }
}

export function saveOtaConfig(cfg: Partial<OtaConfig>): void {
  try {
    if (cfg.repo !== undefined) localStorage.setItem(OTA_REPO_KEY, cfg.repo.trim());
    if (cfg.branch !== undefined) localStorage.setItem(OTA_BRANCH_KEY, cfg.branch.trim() || 'main');
    if (cfg.token !== undefined) {
      if (cfg.token.trim()) localStorage.setItem(OTA_TOKEN_KEY, cfg.token.trim());
      else localStorage.removeItem(OTA_TOKEN_KEY);
    }
    if (cfg.autoCheck !== undefined) {
      localStorage.setItem(OTA_AUTO_CHECK_KEY, String(Boolean(cfg.autoCheck)));
    }
  } catch {}
}

export function loadOtaMeta(): OtaMeta | null {
  try {
    const raw = localStorage.getItem(OTA_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.sha) return parsed as OtaMeta;
    return null;
  } catch {
    return null;
  }
}

export function getActiveBuildSha(): string {
  if (typeof window !== 'undefined' && window.__YM_OTA_BOOTED__) {
    return String(window.__YM_OTA_BOOTED__);
  }
  const meta = loadOtaMeta();
  if (meta?.sha) return meta.sha;
  if (typeof document !== 'undefined') {
    const el = document.querySelector<HTMLMetaElement>('meta[name="ym-build-sha"]');
    if (el?.content) return el.content.trim();
  }
  return '';
}

function openOtaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(OTA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(OTA_STORE_NAME)) {
          req.result.createObjectStore(OTA_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCachedOtaBundle(record: OtaCachedRecord): Promise<boolean> {
  const db = await openOtaDb();
  let saved = false;
  if (db) {
    saved = await new Promise<boolean>(resolve => {
      try {
        const tx = db.transaction(OTA_STORE_NAME, 'readwrite');
        tx.objectStore(OTA_STORE_NAME).put(record, OTA_ACTIVE_KEY);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }
  const meta: OtaMeta = {
    sha: record.sha,
    repo: record.repo,
    branch: record.branch,
    updatedAt: record.updatedAt,
    message: record.message,
    source: record.source,
    installedOn: record.installedOn,
    sizeBytes: record.sizeBytes,
  };
  try {
    localStorage.setItem(OTA_META_KEY, JSON.stringify(meta));
  } catch {}
  return saved;
}

export async function loadCachedOtaBundle(): Promise<OtaCachedRecord | null> {
  const db = await openOtaDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(OTA_STORE_NAME, 'readonly');
      const req = tx.objectStore(OTA_STORE_NAME).get(OTA_ACTIVE_KEY);
      req.onsuccess = () => {
        const val = req.result;
        if (val && typeof val === 'object' && typeof val.html === 'string' && val.sha) {
          resolve(val as OtaCachedRecord);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function clearOtaCache(): Promise<void> {
  try {
    localStorage.removeItem(OTA_META_KEY);
  } catch {}
  const db = await openOtaDb();
  if (db) {
    await new Promise<void>(resolve => {
      try {
        const tx = db.transaction(OTA_STORE_NAME, 'readwrite');
        tx.objectStore(OTA_STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    try {
      db.close();
    } catch {}
  }
  try {
    if (typeof indexedDB !== 'undefined') {
      await new Promise<void>(resolve => {
        const req = indexedDB.deleteDatabase(OTA_DB_NAME);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }
  } catch {}
}

function buildGhHeaders(token: string, accept = 'application/vnd.github+json'): Record<string, string> {
  const h: Record<string, string> = { Accept: accept };
  if (token.trim()) h.Authorization = `Bearer ${token.trim()}`;
  return h;
}

async function fetchCandidateHtml(
  repo: string,
  candidate: OtaSourceCandidate,
  token: string
): Promise<{ html: string; sha: string } | null> {
  if (candidate.kind === 'release') {
    const relRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: buildGhHeaders(token),
      signal: AbortSignal.timeout(15000),
    });
    if (!relRes.ok) return null;
    const relData: any = await relRes.json();
    const assets: any[] = Array.isArray(relData?.assets) ? relData.assets : [];
    const htmlAsset =
      assets.find(a => /^index\.html$/i.test(String(a?.name || ''))) ||
      assets.find(a => /\.html$/i.test(String(a?.name || '')));
    if (!htmlAsset) return null;
    const url = token.trim() ? htmlAsset.url : htmlAsset.browser_download_url || htmlAsset.url;
    if (!url) return null;
    const assetRes = await fetch(url, {
      headers: token.trim()
        ? buildGhHeaders(token, 'application/octet-stream')
        : { Accept: 'text/html,*/*' },
      signal: AbortSignal.timeout(45000),
    });
    if (!assetRes.ok) return null;
    const html = await assetRes.text();
    const check = isValidBundledAppHtml(html);
    if (!check.ok) return null;
    return {
      html,
      sha: check.sha || String(relData?.tag_name || relData?.target_commitish || '').slice(0, 40),
    };
  }

  // Content file fetch: raw.githubusercontent.com for public repos (fast, no API rate limit),
  // api.github.com raw endpoint for private repos or fallback.
  const urls: Array<{ url: string; headers: Record<string, string> }> = [];
  if (token.trim()) {
    urls.push({
      url: `https://api.github.com/repos/${repo}/contents/${candidate.path}?ref=${encodeURIComponent(candidate.branch)}`,
      headers: buildGhHeaders(token, 'application/vnd.github.raw+json'),
    });
  } else {
    urls.push(
      {
        url: `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(candidate.branch)}/${candidate.path}?t=${Date.now()}`,
        headers: { Accept: 'text/html,*/*' },
      },
      {
        url: `https://api.github.com/repos/${repo}/contents/${candidate.path}?ref=${encodeURIComponent(candidate.branch)}`,
        headers: buildGhHeaders('', 'application/vnd.github.raw+json'),
      }
    );
  }

  for (const attempt of urls) {
    try {
      const r = await fetch(attempt.url, {
        headers: attempt.headers,
        signal: AbortSignal.timeout(35000),
      });
      if (!r.ok) continue;
      const html = await r.text();
      const check = isValidBundledAppHtml(html);
      if (check.ok) {
        return { html, sha: check.sha || extractOtaBuildShaFromHtml(html) };
      }
    } catch {}
  }
  return null;
}

export async function checkGitHubOtaUpdate(cfg: {
  repo: string;
  branch?: string;
  token?: string;
  currentSha?: string;
}): Promise<OtaCheckResult> {
  const repo = parseGhRepoSpec(cfg.repo);
  const branch = validateGhBranch(cfg.branch || 'main');
  if (!repo || !branch) {
    throw new Error('فرمت ریپازیتوری باید به شکل owner/repo و نام شاخه معتبر باشد.');
  }
  const token = String(cfg.token || '').trim();
  const currentSha = cfg.currentSha ?? getActiveBuildSha();

  // Single request to list branches (avoids blind 404s & protects GitHub API rate limits)
  let hasOfflineBranch = false;
  let branchCheckOk = false;
  try {
    const br = await fetch(`https://api.github.com/repos/${repo}/branches?per_page=100`, {
      headers: buildGhHeaders(token),
      signal: AbortSignal.timeout(10000),
    });
    if (br.ok) {
      branchCheckOk = true;
      const list: any[] = await br.json();
      if (Array.isArray(list)) {
        hasOfflineBranch = list.some(b => b?.name === 'offline-build');
      }
    }
  } catch {}

  let offlineMeta: { sha: string; message: string; date: string; author: string } | null = null;
  if (hasOfflineBranch || !branchCheckOk) {
    try {
      const metaUrl = token
        ? `https://api.github.com/repos/${repo}/contents/meta.json?ref=offline-build`
        : `https://raw.githubusercontent.com/${repo}/offline-build/meta.json?t=${Date.now()}`;
      const r = await fetch(metaUrl, {
        headers: token ? buildGhHeaders(token, 'application/vnd.github.raw+json') : {},
        signal: AbortSignal.timeout(10000),
      });
      if (r.ok) {
        const d: any = await r.json();
        if (d && typeof d === 'object' && d.sha) {
          offlineMeta = {
            sha: String(d.sha),
            message: String(d.message || 'نسخه آماده آفلاین').split('\n')[0],
            date: String(d.builtAt || d.date || ''),
            author: String(d.author || ''),
          };
        }
      }
    } catch {}
  }

  let latestSha = offlineMeta?.sha || '';
  let latestMessage = offlineMeta?.message || '';
  let latestDate = offlineMeta?.date || '';
  let author = offlineMeta?.author || '';
  let sourceLabel = offlineMeta ? 'offline-build/index.html' : '';
  let sourceCandidate: OtaSourceCandidate | undefined = offlineMeta
    ? { kind: 'content', branch: 'offline-build', path: 'index.html', label: 'offline-build/index.html' }
    : undefined;

  if (!offlineMeta) {
    const r = await fetch(
      `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`,
      { headers: buildGhHeaders(token), signal: AbortSignal.timeout(12000) }
    );
    if (!r.ok) {
      const msg =
        r.status === 404
          ? 'ریپازیتوری یا شاخه پیدا نشد (اگر خصوصی است، Token وارد کنید).'
          : r.status === 401 || r.status === 403
            ? 'دسترسی به GitHub رد شد یا محدودیت درخواست پر شده است.'
            : `خطای گیت‌هاب (${r.status})`;
      throw new Error(msg);
    }
    const d: any = await r.json();
    latestSha = String(d?.sha || '');
    latestMessage = String(d?.commit?.message || '').split('\n')[0];
    latestDate = String(d?.commit?.committer?.date || d?.commit?.author?.date || '');
    author = String(d?.commit?.author?.name || '');

    // Check root listing once instead of spamming 404 probes
    try {
      const rootRes = await fetch(
        `https://api.github.com/repos/${repo}/contents?ref=${encodeURIComponent(branch)}`,
        { headers: buildGhHeaders(token), signal: AbortSignal.timeout(10000) }
      );
      if (rootRes.ok) {
        const entries: any[] = await rootRes.json();
        if (Array.isArray(entries)) {
          const names = new Set(entries.map(e => String(e?.name || '')));
          if (names.has('YouTube-Manager-Offline.html')) {
            sourceCandidate = {
              kind: 'content',
              branch,
              path: 'YouTube-Manager-Offline.html',
              label: `${branch}/YouTube-Manager-Offline.html`,
            };
            sourceLabel = sourceCandidate.label;
          } else if (names.has('dist')) {
            const distRes = await fetch(
              `https://api.github.com/repos/${repo}/contents/dist?ref=${encodeURIComponent(branch)}`,
              { headers: buildGhHeaders(token), signal: AbortSignal.timeout(8000) }
            );
            if (distRes.ok) {
              const distEntries: any[] = await distRes.json();
              if (Array.isArray(distEntries) && distEntries.some(e => e?.name === 'index.html')) {
                sourceCandidate = {
                  kind: 'content',
                  branch,
                  path: 'dist/index.html',
                  label: `${branch}/dist/index.html`,
                };
                sourceLabel = sourceCandidate.label;
              }
            }
          }
        }
      }
    } catch {}

    // If still not found and offline-build branch exists without meta.json, check it
    if (!sourceCandidate && hasOfflineBranch) {
      sourceCandidate = {
        kind: 'content',
        branch: 'offline-build',
        path: 'index.html',
        label: 'offline-build/index.html',
      };
      sourceLabel = sourceCandidate.label;
    }
  }

  return {
    repo,
    branch,
    currentSha,
    latestSha,
    latestMessage,
    latestDate,
    author,
    updateAvailable: compareOtaUpdate(currentSha, latestSha),
    hasPrebuiltHtml: Boolean(sourceCandidate),
    sourceLabel,
    sourceCandidate,
  };
}

export async function downloadAndSaveOtaUpdate(cfg: {
  repo: string;
  branch?: string;
  token?: string;
}): Promise<OtaCachedRecord> {
  const repo = parseGhRepoSpec(cfg.repo);
  const branch = validateGhBranch(cfg.branch || 'main');
  if (!repo || !branch) {
    throw new Error('فرمت ریپازیتوری باید به شکل owner/repo و نام شاخه معتبر باشد.');
  }
  const token = String(cfg.token || '').trim();

  let latestSha = '';
  let latestMessage = 'بروزرسانی از GitHub';
  let candidates: OtaSourceCandidate[] = [];
  try {
    const check = await checkGitHubOtaUpdate({ repo, branch, token });
    latestSha = check.latestSha;
    latestMessage = check.latestMessage || latestMessage;
    if (check.sourceCandidate) {
      candidates = [check.sourceCandidate];
    }
  } catch {}

  if (!candidates.length) {
    candidates = buildGhOtaSources(repo, branch);
  }
  let picked: { html: string; sha: string; label: string } | null = null;
  for (const c of candidates) {
    const res = await fetchCandidateHtml(repo, c, token);
    if (res) {
      picked = { html: res.html, sha: res.sha || latestSha, label: c.label };
      break;
    }
  }

  if (!picked) {
    throw new Error(
      'فایل آماده index.html در ریپازیتوری پیدا نشد. یک‌بار Push جدید انجام دهید تا GitHub Actions آن را بسازد یا فایل dist/index.html را روی گیت‌هاب قرار دهید.'
    );
  }

  const finalSha = latestSha || picked.sha || `ota-${Date.now()}`;
  const guardedHtml = injectOtaBootGuard(picked.html, finalSha);
  const installedOn =
    typeof location !== 'undefined' && location.protocol !== 'file:'
      ? location.origin
      : 'file:';

  const record: OtaCachedRecord = {
    html: guardedHtml,
    sha: finalSha,
    repo,
    branch,
    updatedAt: new Date().toISOString(),
    message: latestMessage,
    source: picked.label,
    installedOn,
    sizeBytes: new Blob([guardedHtml]).size,
  };

  await saveCachedOtaBundle(record);
  return record;
}

export function applyOtaHtmlNow(html: string, sha: string): void {
  const guarded = injectOtaBootGuard(html, sha);
  window.__YM_OTA_BOOTED__ = sha;
  document.open();
  document.write(guarded);
  document.close();
}

export async function revertOtaToBase(): Promise<void> {
  await clearOtaCache();
  window.__YM_OTA_BOOTED__ = '';
  const url = new URL(window.location.href);
  url.searchParams.delete('safe');
  window.location.replace(url.toString());
}

export function triggerHtmlDownload(html: string, filename = 'index.html'): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function exportStandaloneIndexHtml(): Promise<void> {
  if (typeof location !== 'undefined' && /^https?:$/i.test(location.protocol)) {
    const res = await fetch('/api/offline-html');
    if (res.ok) {
      const html = await res.text();
      triggerHtmlDownload(html, 'index.html');
      return;
    }
  }
  const cached = await loadCachedOtaBundle();
  if (cached?.html) {
    triggerHtmlDownload(cached.html, 'index.html');
    return;
  }
  const docHtml = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
  triggerHtmlDownload(docHtml, 'index.html');
}
