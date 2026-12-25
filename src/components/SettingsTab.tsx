import React, { useEffect, useRef, useState } from 'react';
import { normalizeAppData } from '../core/sync';
import {
  exportLibraryJson,
  loadGistConfig,
  saveGistConfig,
  shareLibraryJson,
} from '../lib/fileSync';
import {
  applyOtaHtmlNow,
  checkGitHubOtaUpdate,
  downloadAndSaveOtaUpdate,
  exportStandaloneIndexHtml,
  loadOtaConfig,
  loadOtaMeta,
  revertOtaToBase,
  saveOtaConfig,
  type OtaMeta,
} from '../lib/otaUpdater';
import {
  getStoredApiKey,
  getStoredDlEndpoint,
  isHttpOrigin,
  setStoredApiKey,
  setStoredDlEndpoint,
} from '../lib/youtubeApi';
import { mergeLibraryStates, useLibrary } from '../state/useLibraryStore';

export const SettingsTab: React.FC = () => {
  const {
    appData,
    replaceAppData,
    parseAndApplyTakeoutHistory,
    linkHistory,
    syncHistoryNow,
    cloudStatus,
    cloudSignIn,
    cloudSignOut,
    cloudSyncNow,
    gistStatusText,
    refreshGistUi,
    gistSyncNow,
    oneDriveStatusText,
    oneDriveConnected,
    linkOneDriveFile,
    syncOneDriveNow,
    openModal,
    toast,
  } = useLibrary();

  // Gist / API / Updater states
  const initialGist = loadGistConfig();
  const [ghToken, setGhToken] = useState(initialGist.token);
  const [ghGistId, setGhGistId] = useState(initialGist.gistId);
  const [ghAuto, setGhAuto] = useState(initialGist.auto);
  const [apiKeyInput, setApiKeyInput] = useState(() => getStoredApiKey());
  const [dlEndpointInput, setDlEndpointInput] = useState(() => getStoredDlEndpoint());

  const initialOta = loadOtaConfig();
  const [updRepo, setUpdRepo] = useState(initialOta.repo);
  const [updBranch, setUpdBranch] = useState(initialOta.branch);
  const [updToken, setUpdToken] = useState(initialOta.token);
  const [updAutoCheck, setUpdAutoCheck] = useState(initialOta.autoCheck);
  const [otaMeta, setOtaMeta] = useState<OtaMeta | null>(() => loadOtaMeta());
  const [updLocal, setUpdLocal] = useState<{
    sha: string;
    version: string;
    hasGit: boolean;
    isBuilt: boolean;
    updatedAt?: string;
  } | null>(null);
  const [updCheckRes, setUpdCheckRes] = useState<{
    updateAvailable: boolean;
    latestSha: string;
    latestMessage: string;
    latestDate: string;
    author: string;
    hasPrebuiltHtml?: boolean;
    sourceLabel?: string;
  } | null>(null);
  const [updMsg, setUpdMsg] = useState<{ text: string; ok: boolean; needsReload?: boolean } | null>(
    null
  );
  const [updBusy, setUpdBusy] = useState(false);
  const [offlineHtmlBusy, setOfflineHtmlBusy] = useState(false);

  const takeoutFileRef = useRef<HTMLInputElement>(null);
  const importFileRef = useRef<HTMLInputElement>(null);
  const mergeFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isHttpOrigin()) return;
    fetch('/api/app-update/status')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d) {
          setUpdLocal(d);
          if (d.repo && !updRepo) setUpdRepo(d.repo);
          if (d.branch && updBranch === 'main') setUpdBranch(d.branch);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveUpdaterPrefs = (repo: string, branch: string, token = updToken, autoCheck = updAutoCheck) => {
    saveOtaConfig({ repo, branch, token, autoCheck });
  };

  const handleCheckUpdate = async () => {
    if (!updRepo.trim()) {
      setUpdMsg({ text: 'ابتدا نام ریپازیتوری را به شکل owner/repo وارد کنید.', ok: false });
      return;
    }
    saveUpdaterPrefs(updRepo, updBranch, updToken, updAutoCheck);
    setUpdBusy(true);
    setUpdMsg({ text: '⏳ در حال بررسی آخرین نسخه در GitHub...', ok: true });
    try {
      // Direct browser GitHub API check works on Android, iOS, file://, and desktop without any server!
      const d = await checkGitHubOtaUpdate({
        repo: updRepo.trim(),
        branch: updBranch.trim() || 'main',
        token: updToken.trim(),
        currentSha: otaMeta?.sha || updLocal?.sha || undefined,
      });
      setUpdCheckRes(d);
      setUpdMsg({
        text: d.updateAvailable
          ? d.hasPrebuiltHtml
            ? `🆕 نسخه جدید آماده است (${String(d.latestSha).slice(0, 7)}): ${d.latestMessage}`
            : `🆕 کامیت جدید پیدا شد (${String(d.latestSha).slice(0, 7)}): ${d.latestMessage} — فایل آماده index.html هنوز روی گیت‌هاب ساخته نشده`
          : `✅ برنامه روی آخرین نسخه است (${String(d.latestSha).slice(0, 7)})`,
        ok: true,
      });
    } catch (e: any) {
      setUpdMsg({ text: '❌ ' + (e?.message || 'بررسی ناموفق بود'), ok: false });
    } finally {
      setUpdBusy(false);
    }
  };

  const handleApplyUpdate = async () => {
    if (!updRepo.trim()) {
      setUpdMsg({ text: 'ابتدا نام ریپازیتوری (owner/repo) را وارد کنید.', ok: false });
      return;
    }
    saveUpdaterPrefs(updRepo, updBranch, updToken, updAutoCheck);
    setUpdBusy(true);
    setUpdMsg({
      text: '⏳ در حال دریافت آخرین نسخه آماده از GitHub...',
      ok: true,
    });
    try {
      // 1) Try pure client-side OTA update first (works everywhere including Android & file://)
      try {
        const record = await downloadAndSaveOtaUpdate({
          repo: updRepo.trim(),
          branch: updBranch.trim() || 'main',
          token: updToken.trim(),
        });
        setOtaMeta(record);
        setUpdCheckRes(null);
        setUpdMsg({
          text: `✅ نسخه جدید (${record.sha.slice(0, 7)}) ذخیره شد و همین حالا اعمال می‌شود!`,
          ok: true,
          needsReload: true,
        });
        toast('✅ بروزرسانی کامل شد — در حال بارگذاری نسخه جدید');
        setTimeout(() => {
          applyOtaHtmlNow(record.html, record.sha);
        }, 450);
        return;
      } catch (otaErr: any) {
        // 2) If running behind local/web Node server and prebuilt file isn't on GitHub yet, fall back to server updater
        if (!isHttpOrigin()) {
          throw otaErr;
        }
        setUpdMsg({
          text: '⏳ فایل آماده آفلاین روی گیت‌هاب نبود؛ در حال دریافت و بیلد از طریق سرور...',
          ok: true,
        });
      }

      const r = await fetch('/api/app-update/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: updRepo.trim(),
          branch: updBranch.trim() || 'main',
          token: updToken.trim(),
        }),
      });
      const d = await r.json();
      if (!r.ok) {
        setUpdMsg({ text: '❌ ' + (d?.error || 'بروزرسانی ناموفق بود'), ok: false });
        return;
      }
      setUpdCheckRes(null);
      setUpdLocal(prev =>
        prev ? { ...prev, sha: d.sha || prev.sha, isBuilt: true, updatedAt: new Date().toISOString() } : prev
      );
      setUpdMsg({
        text: d.message || '✅ بروزرسانی انجام شد! روی «ریلود صفحه» بزنید.',
        ok: true,
        needsReload: true,
      });
      toast('✅ بروزرسانی کامل شد — صفحه را ریلود کنید');
    } catch (e: any) {
      setUpdMsg({ text: '❌ خطا در بروزرسانی: ' + (e?.message || e), ok: false });
    } finally {
      setUpdBusy(false);
    }
  };

  const handleTakeoutUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = ev => {
      const count = parseAndApplyTakeoutHistory(String(ev.target?.result || ''));
      toast(count ? `✅ ${count} ویدیوی دیده‌شده ثبت شد` : 'موردی در فایل پیدا نشد');
    };
    r.readAsText(f);
    e.target.value = '';
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const data = JSON.parse(String(ev.target?.result || ''));
        if (data && data.version && Array.isArray(data.savedVideos)) {
          replaceAppData(normalizeAppData(data));
          toast('اطلاعات با موفقیت وارد شد');
        } else {
          toast('فایل نامعتبر است');
        }
      } catch {
        toast('فایل نامعتبر است');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSmartMergeJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const data = JSON.parse(String(ev.target?.result || ''));
        if (
          data &&
          typeof data === 'object' &&
          (Array.isArray(data.savedVideos) ||
            Array.isArray(data.previewQueue) ||
            Array.isArray(data.channels))
        ) {
          const merged = mergeLibraryStates(appData, data);
          replaceAppData(merged);
          toast(
            `🔀 ادغام هوشمند انجام شد (${merged.savedVideos.length} آرشیو، ${merged.previewQueue.length} پیش‌نمایش)`
          );
        } else {
          toast('ساختار فایل معتبر نیست');
        }
      } catch {
        toast('فایل نامعتبر است');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleShareSync = async () => {
    const res = await shareLibraryJson(appData);
    if (res === 'shared') toast('✅ فایل ارسال شد');
    else if (res === 'downloaded') {
      toast('📥 فایل دانلود شد — می‌توانید آن را به تلگرام یا OneDrive بفرستید و در دستگاه دیگر «ادغام هوشمند» بزنید');
    }
  };

  const handleDownloadOfflineHtml = async () => {
    if (offlineHtmlBusy) return;
    setOfflineHtmlBusy(true);
    toast('⏳ در حال آماده‌سازی فایل مستقل index.html...');
    try {
      await exportStandaloneIndexHtml();
      toast('✅ فایل آماده index.html دانلود شد — روی اندروید، آیفون و لپ‌تاپ مستقیم باز می‌شود');
    } catch {
      toast('❌ خطا در ساخت یا دانلود index.html');
    } finally {
      setOfflineHtmlBusy(false);
    }
  };

  return (
    <section className="tab-panel" aria-label="تنظیمات و پشتیبان‌گیری">
      <div className="settings-stack">
        {/* Section 1: Watch History */}
        <div className="section">
          <h3>۱. همگام‌سازی خودکار تاریخچه تماشا</h3>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="btn-primary" onClick={linkHistory}>
              🔗 اتصال دائمی فایل تاریخچه (Takeout JSON)
            </button>
            <button type="button" className="outline" onClick={() => syncHistoryNow(true)}>
              🔄 همگام‌سازی الان
            </button>
            <input
              ref={takeoutFileRef}
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              onChange={handleTakeoutUpload}
            />
            <button
              type="button"
              className="outline"
              onClick={() => takeoutFileRef.current?.click()}
            >
              📥 ورود یکباره (یا موبایل)
            </button>
          </div>
        </div>

        {/* Section 2: Backup & OneDrive / Telegram Sync */}
        <div className="section">
          <h3>۲. پشتیبان‌گیری و همگام‌سازی بدون حساب (OneDrive / تلگرام / فایل)</h3>
          <p style={{ fontSize: 13.5, opacity: 0.85, margin: '4px 0 10px' }}>
            برای انتقال کامل بین <b>ویندوز و موبایل</b>: روی دکمه «ارسال / اشتراک فایل همگام‌سازی»
            بزنید و فایل را به Saved Messages تلگرام یا پوشه OneDrive بفرستید، سپس در دستگاه دیگر با{' '}
            <b>«ادغام هوشمند (Merge)»</b> وارد کنید تا هیچ ویدیویی از هیچ‌کدام حذف نشود.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => exportLibraryJson(appData)}
            >
              📤 خروجی کامل (Export JSON)
            </button>
            <input
              ref={mergeFileRef}
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              onChange={handleSmartMergeJson}
            />
            <button
              type="button"
              className="success"
              onClick={() => mergeFileRef.current?.click()}
              title="ادغام فایل دستگاه دیگر با داده‌های فعلی بدون پاک شدن موارد جدید"
            >
              🔀 ادغام هوشمند (Merge Sync)
            </button>
            <input
              ref={importFileRef}
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              onChange={handleImportJson}
            />
            <button
              type="button"
              className="outline"
              onClick={() => importFileRef.current?.click()}
            >
              📥 جایگزینی کامل (Import)
            </button>
            <button
              type="button"
              className="outline"
              onClick={handleShareSync}
              title="ارسال مستقیم فایل همگام‌سازی به تلگرام، OneDrive یا اپلیکیشن‌های گوشی"
            >
              📲 ارسال / اشتراک فایل همگام‌سازی
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={offlineHtmlBusy}
              onClick={handleDownloadOfflineHtml}
              title="دانلود یک فایل آماده index.html که روی اندروید، آیفون، ویندوز و مک بدون نصب و سرور باز می‌شود"
            >
              {offlineHtmlBusy
                ? '⏳ در حال ساخت index.html...'
                : '🌐 دانلود نسخه آماده index.html'}
            </button>
          </div>

          <div className="sync-sub-box">
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 6 }}>
              📂 همگام‌سازی خودکار با فایل OneDrive (ویندوز Chrome/Edge)
            </div>
            <div style={{ fontSize: 12.5, opacity: 0.82, marginBottom: 8 }}>
              یک فایل JSON خالی داخل پوشه <b>OneDrive</b> خود انتخاب کنید؛ بعد از هر تغییر به صورت
              خودکار داده‌ها ادغام و داخل آن ذخیره می‌شوند.
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className="outline" onClick={linkOneDriveFile}>
                🔗 اتصال به فایل JSON در OneDrive
              </button>
              {oneDriveConnected && (
                <button
                  type="button"
                  className="success"
                  onClick={() => syncOneDriveNow(true)}
                >
                  🔄 همگام‌سازی فایل الان
                </button>
              )}
              {oneDriveStatusText && (
                <span style={{ fontSize: 12.5, opacity: 0.85 }}>{oneDriveStatusText}</span>
              )}
            </div>
          </div>
        </div>

        {/* Section 3: Cloud Sync (Google + GitHub Gist) */}
        <div className="section">
          <h3>۳. همگام‌سازی آنلاین و ابری (ویندوز ↔ موبایل بدون نیاز به فایل)</h3>
          <div style={{ fontSize: 13, opacity: 0.85, marginBottom: 10 }}>
            {cloudStatus.userText}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {!cloudStatus.signedIn ? (
              <button type="button" className="btn-primary" onClick={cloudSignIn}>
                🔐 ورود با گوگل و همگام‌سازی
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="success"
                  onClick={() => cloudSyncNow(true)}
                >
                  ☁️ همگام‌سازی فوری
                </button>
                <button type="button" className="outline" onClick={cloudSignOut}>
                  خروج از حساب
                </button>
              </>
            )}
          </div>
          {cloudStatus.metaText && (
            <div style={{ fontSize: 12, opacity: 0.75, marginTop: 8 }}>
              {cloudStatus.metaText}
            </div>
          )}

          <div className="sync-sub-box">
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 6 }}>
              🐙 همگام‌سازی آنلاین با GitHub Gist خصوصی (کار می‌کند هم روی وب، هم داخل فایل HTML
              آفلاین گوشی و ویندوز!)
            </div>
            <div style={{ fontSize: 12.5, opacity: 0.82, marginBottom: 8 }}>
              یک{' '}
              <a
                href="https://github.com/settings/tokens/new?scopes=gist&description=YouTube+Manager"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#3b82f6' }}
              >
                GitHub Personal Access Token (با تیک gist)
              </a>{' '}
              بسازید و اینجا وارد کنید؛ سپس فقط کافی است در گوشی و ویندوز دکمه «همگام‌سازی
              آنلاین» را بزنید (حتی بعد از دانلود ZIP).
            </div>
            <div className="gist-form-row">
              <input
                type="password"
                value={ghToken}
                onChange={e => setGhToken(e.target.value)}
                placeholder="ghp_... (GitHub Token با دسترسی gist)"
                aria-label="GitHub Token"
                style={{ flex: '2 1 220px', direction: 'ltr' }}
              />
              <input
                type="text"
                value={ghGistId}
                onChange={e => setGhGistId(e.target.value)}
                placeholder="Gist ID (اختیاری — بار اول خودکار ساخته می‌شود)"
                aria-label="Gist ID"
                style={{ flex: '1.5 1 180px', direction: 'ltr' }}
              />
              <button
                type="button"
                className="outline"
                onClick={() => {
                  saveGistConfig(ghToken, ghGistId, ghAuto);
                  refreshGistUi();
                  toast('تنظیمات GitHub Gist ذخیره شد');
                }}
              >
                💾 ذخیره
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={async () => {
                  await gistSyncNow(true, ghToken, ghGistId);
                  setGhGistId(loadGistConfig().gistId);
                }}
              >
                ☁️ همگام‌سازی آنلاین با Gist
              </button>
            </div>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                marginTop: 8,
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={ghAuto}
                onChange={e => {
                  const checked = e.target.checked;
                  setGhAuto(checked);
                  saveGistConfig(ghToken, ghGistId, checked);
                  refreshGistUi();
                  if (checked && ghToken.trim() && ghGistId.trim()) {
                    void gistSyncNow(false, ghToken, ghGistId);
                  }
                }}
              />
              همگام‌سازی خودکار در پس‌زمینه بعد از هر تغییر
            </label>
            {gistStatusText && (
              <div style={{ fontSize: 12.5, opacity: 0.85, marginTop: 6 }}>{gistStatusText}</div>
            )}
          </div>
        </div>

        {/* Section 4: YouTube API & Download Endpoint */}
        <div className="section">
          <h3>۴. کلید YouTube API و سرور دانلود</h3>
          <p className="api-hint">
            اگر پلی‌لیست‌های طولانی از سرور عمومی لود نشد، یک API Key رایگان از Google Cloud
            بگیر و اینجا وارد کن (فقط در مرورگر خودت ذخیره می‌ماند):
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <input
              type="text"
              value={apiKeyInput}
              onChange={e => setApiKeyInput(e.target.value)}
              placeholder="AIza..."
              aria-label="YouTube API Key"
              style={{ width: 280, direction: 'ltr' }}
            />
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setStoredApiKey(apiKeyInput);
                toast('کلید ذخیره شد');
              }}
            >
              💾 ذخیره کلید
            </button>
          </div>

          <p className="api-hint" style={{ marginTop: 14 }}>
            آدرس سرور دانلود اختصاصی (اختیاری — برای دانلود مستقیم روی فایل محلی مثلاً یک سرور
            Cobalt یا دامنه اپ):
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <input
              type="url"
              value={dlEndpointInput}
              onChange={e => setDlEndpointInput(e.target.value)}
              placeholder="https://your-cobalt-instance.example/"
              aria-label="آدرس سرور دانلود"
              style={{ width: 280, direction: 'ltr' }}
            />
            <button
              type="button"
              className="outline"
              onClick={() => {
                setStoredDlEndpoint(dlEndpointInput);
                toast('آدرس سرور دانلود ذخیره شد');
              }}
            >
              💾 ذخیره سرور دانلود
            </button>
          </div>
        </div>

        {/* Section 5: GitHub Direct Self-Updater (Works on Android, Desktop & Offline index.html!) */}
        <div className="section gh-updater-box">
          <h3>۵. بروزرسانی خودکار برنامه از GitHub (روی اندروید، لپ‌تاپ و وب)</h3>
          <p style={{ fontSize: 13.5, opacity: 0.88, margin: '4px 0 10px', lineHeight: 1.75 }}>
            بدون نیاز به سرور، ترمینال یا فایل‌های اجرایی: کافی است آدرس ریپوی <b>GitHub</b> خود
            را یک‌بار اینجا ذخیره کنید تا برنامه حتی داخل فایل مستقل <code>index.html</code> روی
            <b> اندروید و لپ‌تاپ</b> مستقیم خودش را از گیت‌هاب بروز کند و در حافظه مرورگر نگه
            دارد.
          </p>
          <div className="gh-note-box">
            <b>💡 چطور همیشه بدون دردسر اجرا شود؟</b> با دکمه زیر یک فایل آماده{' '}
            <code dir="ltr">index.html</code> دانلود کنید و روی هر دستگاهی (گوشی یا کامپیوتر) مستقیم
            با مرورگر باز کنید. هر بار تغییری در گیت‌هاب Push کنید، GitHub Actions به‌صورت خودکار
            فایل آماده را در شاخه <code dir="ltr">offline-build</code> می‌سازد تا این بخش درجا آن
            را دریافت و جایگزین کند.
          </div>
          <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="success"
              disabled={offlineHtmlBusy}
              onClick={handleDownloadOfflineHtml}
            >
              {offlineHtmlBusy
                ? '⏳ در حال ساخت index.html...'
                : '📦 دانلود فایل آماده تک‌صفحه (index.html)'}
            </button>
            {otaMeta && (
              <button
                type="button"
                className="outline"
                disabled={updBusy}
                onClick={async () => {
                  await revertOtaToBase();
                }}
              >
                ↩️ بازگشت به نسخه پایه
              </button>
            )}
          </div>

          {(otaMeta || updLocal) && (
            <div style={{ fontSize: 12.5, opacity: 0.85, marginTop: 10 }}>
              {otaMeta ? (
                <>
                  نسخه کش‌شده روی این دستگاه:{' '}
                  <code dir="ltr">{otaMeta.sha.slice(0, 7)}</code> · منبع:{' '}
                  <code dir="ltr">{otaMeta.source}</code> ·{' '}
                  {Math.round(otaMeta.sizeBytes / 1024)} KB ·{' '}
                  {otaMeta.updatedAt.slice(0, 10)}
                </>
              ) : updLocal ? (
                <>
                  نسخه فعلی: <b>v{updLocal.version}</b>
                  {updLocal.sha ? (
                    <>
                      {' '}
                      · کامیت: <code dir="ltr">{updLocal.sha.slice(0, 7)}</code>
                    </>
                  ) : null}
                  {updLocal.updatedAt ? <> · آخرین بروزرسانی: {updLocal.updatedAt.slice(0, 10)}</> : null}
                </>
              ) : null}
            </div>
          )}

          <div className="gist-form-row" style={{ marginTop: 10 }}>
            <input
              type="text"
              value={updRepo}
              onChange={e => setUpdRepo(e.target.value)}
              placeholder="owner/repo (یا لینک کامل GitHub)"
              aria-label="نام ریپازیتوری GitHub"
              style={{ flex: '2 1 210px', direction: 'ltr' }}
            />
            <input
              type="text"
              value={updBranch}
              onChange={e => setUpdBranch(e.target.value)}
              placeholder="branch (مثلاً main)"
              aria-label="نام شاخه GitHub"
              style={{ flex: '1 1 110px', direction: 'ltr' }}
            />
            <input
              type="password"
              value={updToken}
              onChange={e => setUpdToken(e.target.value)}
              placeholder="GitHub Token (فقط برای ریپوی خصوصی)"
              aria-label="توکن گیت‌هاب برای آپدیت"
              style={{ flex: '1.5 1 180px', direction: 'ltr' }}
            />
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              marginTop: 8,
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={updAutoCheck}
              onChange={e => {
                const checked = e.target.checked;
                setUpdAutoCheck(checked);
                saveUpdaterPrefs(updRepo, updBranch, updToken, checked);
                toast(
                  checked
                    ? 'بررسی خودکار آپدیت هنگام باز شدن برنامه فعال شد'
                    : 'بررسی خودکار آپدیت غیرفعال شد'
                );
              }}
            />
            بررسی و دریافت خودکار نسخه جدید هنگام باز شدن برنامه (روی اندروید و لپ‌تاپ)
          </label>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <button
              type="button"
              className="outline"
              disabled={updBusy}
              onClick={handleCheckUpdate}
            >
              🔍 بررسی نسخه جدید
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={updBusy}
              onClick={handleApplyUpdate}
            >
              🚀 دریافت و بروزرسانی خودکار برنامه
            </button>
            {updMsg?.needsReload && (
              <button
                type="button"
                className="success"
                onClick={() => window.location.reload()}
              >
                🔄 ریلود صفحه
              </button>
            )}
          </div>

          {updCheckRes && (
            <div style={{ fontSize: 12.5, opacity: 0.82, marginTop: 8 }}>
              آخرین نسخه گیت‌هاب: <code dir="ltr">{updCheckRes.latestSha.slice(0, 7)}</code> ·{' '}
              {updCheckRes.latestMessage} {updCheckRes.author ? `(${updCheckRes.author})` : ''}
              {updCheckRes.sourceLabel ? (
                <>
                  {' '}
                  · فایل: <code dir="ltr">{updCheckRes.sourceLabel}</code>
                </>
              ) : null}
            </div>
          )}

          {updMsg && (
            <div
              style={{
                marginTop: 8,
                fontSize: 13.5,
                fontWeight: 600,
                color: updMsg.ok ? '#22c55e' : '#ef4444',
              }}
            >
              {updMsg.text}
            </div>
          )}
        </div>

        {/* Section 6: Factory Reset */}
        <div
          className="section"
          dir="rtl"
          style={{
            borderColor: 'rgba(239, 68, 68, 0.55)',
            textAlign: 'right',
          }}
        >
          <h3 style={{ color: '#ef4444' }}>۶. بازنشانی کارخانه (شروع از صفر)</h3>
          <p style={{ fontSize: 13.5, opacity: 0.85, margin: '4px 0 12px', lineHeight: 1.75 }}>
            اگر می‌خواهید اپ دقیقاً مثل اولین بار بدون هیچ ویدیو، کانال، دسته‌بندی، صف، تنظیمات یا
            اتصال همگام‌سازی باز شود، از این گزینه استفاده کنید. (اطلاعات قبلی شما در فایل پشتیبان
            یا حساب ابری دست‌نخورده می‌ماند.)
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="danger"
              onClick={() => openModal({ type: 'factory-reset' })}
            >
              🏭 ریست فکتوری (پاک کردن همه چیز)
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
