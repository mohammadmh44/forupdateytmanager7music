/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  esc,
  decodeHtml,
  safeText,
  hexToRgba,
  formatViews,
  normSearchText,
  getVideoThumbUrl,
  videoCats,
  setVideoCats,
  previewCats,
  setPreviewCats,
  stampCatsUpdated,
  isFallbackVideoTitle,
} from './core/utils';
import {
  parseLinks,
  plParse,
  extractTakeoutIds,
  parseChannelsInput,
  parseTakeoutSubscriptions,
  parseUnifiedLinks,
} from './core/parsers';
import {
  parsePriorityFilter,
  filterVideos,
  sortVideos,
  groupPreviewBatches,
  filterPlaylists,
  computeCategoryCounts,
  computeChannelCounts,
  filterChannels,
  filterAndSortCategories,
  searchLibraryAll,
} from './core/filters';
import {
  normalizeAppData,
  chunkArray,
  sanitizeSyncItem,
  buildSyncPayload,
  reconstructAppDataFromCloud,
  mergeLibraryStates,
  pruneDeletedItems,
  reorderListItem,
  computeDeletionTs,
  safeReaddIso,
  mergeTombstones,
  queueItemTsStr,
  extractKnownItemsSnapshot,
  computeLibraryFingerprint,
  reconcileGistSyncState,
  collectFactoryResetKeys,
  shouldClearKeyOnFactoryReset,
} from './core/sync';
import {
  buildGhOtaSources,
  compareOtaUpdate,
  extractOtaBuildShaFromHtml,
  injectOtaBootGuard,
  isValidBundledAppHtml,
  parseGhRepoSpec,
  shouldBootCachedOta,
  validateGhBranch,
} from './core/otaUpdater';
import type { AppData } from './core/types';
import {
  buildDownloadOptions,
  buildYoutubeChannelUrl,
  decodeHtmlEntities,
  formatFileSize,
  normalizeCookieHeader,
  parseChannelPageMeta,
  parseVideoMetaFromHtml,
  parseViewCountFromHtml,
  pickBestThumbnailUrl,
  safeAsciiFilename,
  safeDownloadFilename,
} from './ytHelpers';

test('esc, decodeHtml, and safeText avoid double-escaping and prevent XSS', () => {
  assert.equal(esc('<script>"a"&b</script>'), '&lt;script&gt;&quot;a&quot;&amp;b&lt;/script&gt;');
  assert.equal(decodeHtml('Tom &amp; Jerry &quot;2026&quot;'), 'Tom & Jerry "2026"');
  assert.equal(safeText('A &amp; B <img onerror=1>'), 'A &amp; B &lt;img onerror=1&gt;');
});

test('hexToRgba converts hex colors and handles invalid input', () => {
  assert.equal(hexToRgba('#ff0000', 0.1), 'rgba(255,0,0,0.1)');
  assert.equal(hexToRgba('', 0.1), 'transparent');
  assert.equal(hexToRgba('invalid', 0.5), 'transparent');
});

test('getVideoThumbUrl defaults to fast 16:9 mqdefault and supports hq', () => {
  assert.equal(getVideoThumbUrl('dQw4w9WgXcQ'), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
  assert.equal(getVideoThumbUrl('dQw4w9WgXcQ', 'mq'), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
  assert.equal(getVideoThumbUrl('dQw4w9WgXcQ', 'hq'), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
});

test('parseLinks extracts watch, short, live, embed, youtu.be, and playlists', () => {
  const input = `
    https://www.youtube.com/watch?v=dQw4w9WgXcQ
    https://youtu.be/9bZkp7q19f0?t=12
    https://www.youtube.com/shorts/abcdefghijk
    https://www.youtube.com/playlist?list=PL123456789012
    https://www.youtube.com/watch?v=12345678901&list=RDMM12345
    https://www.youtube.com/@somechannel
  `;
  const parsed = parseLinks(input);
  assert.equal(parsed.length, 6);
  assert.equal(parsed[0].id, 'dQw4w9WgXcQ');
  assert.equal(parsed[0].short, false);
  assert.equal(parsed[1].id, '9bZkp7q19f0');
  assert.equal(parsed[2].id, 'abcdefghijk');
  assert.equal(parsed[2].short, true);
  assert.equal(parsed[3].id, null);
  assert.equal(parsed[3].pl, 'PL123456789012');
  assert.equal(parsed[4].id, '12345678901');
  assert.equal(parsed[4].pl, null);
  assert.equal(parsed[5].id, null);
  assert.equal(parsed[5].pl, null);
});

test('plParse extracts unique playlist IDs and optional video thumbnails', () => {
  const items = plParse(
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabcdefgh123\nPLxyz123456789\nhttps://youtube.com/watch?v=11111111111&list=WL'
  );
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], { id: 'PLabcdefgh123', vid: 'dQw4w9WgXcQ' });
  assert.deepEqual(items[1], { id: 'PLxyz123456789', vid: null });
});

test('parsePriorityFilter handles exact, negative, range, reversed range, and incomplete typing', () => {
  assert.equal(parsePriorityFilter(''), null);
  assert.equal(parsePriorityFilter('6-'), null);
  assert.deepEqual(parsePriorityFilter('6'), { exact: 6 });
  assert.deepEqual(parsePriorityFilter('-2'), { exact: -2 });
  assert.deepEqual(parsePriorityFilter('6-8'), { min: 6, max: 8 });
  assert.deepEqual(parsePriorityFilter('8-6'), { min: 6, max: 8 });
  assert.deepEqual(parsePriorityFilter('-3-2'), { min: -3, max: 2 });
});

test('filterVideos & sortVideos handle status, priority range, shorts, and dates', () => {
  const videos = [
    { id: 'v1', priority: 2, short: false, addedAt: '2026-01-01T00:00:00Z' },
    { id: 'v2', priority: 7, short: true, addedAt: '2026-01-03T00:00:00Z' },
    { id: 'v3', priority: 5, short: false, addedAt: '2026-01-02T00:00:00Z' },
  ];
  const progress = { v1: 100, v2: 40 };

  assert.deepEqual(
    filterVideos(videos, '', 'watched', progress, 'all').map(v => v.id),
    ['v1']
  );
  assert.deepEqual(
    filterVideos(videos, '', 'unwatched', progress, 'all').map(v => v.id),
    ['v2', 'v3']
  );
  assert.deepEqual(
    filterVideos(videos, '5-8', 'all', progress, 'short').map(v => v.id),
    ['v2']
  );
  assert.deepEqual(
    sortVideos(videos, 'priority_desc').map(v => v.id),
    ['v2', 'v3', 'v1']
  );
  assert.deepEqual(
    sortVideos(videos, 'oldest').map(v => v.id),
    ['v1', 'v3', 'v2']
  );
});

test('normalizeAppData migrates legacy watchQueue, single category, and categoryIcons cleanly', () => {
  const legacy = {
    version: '2.1',
    savedVideos: [{ id: 'a1', title: 'Test', category: 'آموزش' }],
    previewQueue: [{ id: 'p1', categories: ['فان', 'عمومی'] }],
    watchQueue: [{ id: 'a1', title: 'Test' }],
    categories: ['عمومی', 'آموزش', 'فان'],
  };
  const norm = normalizeAppData(legacy);
  assert.equal(norm.queues.length, 1);
  assert.equal(norm.queues[0].items.length, 1);
  assert.equal(norm.watchQueue.length, 0);
  assert.deepEqual(norm.savedVideos[0].categories, ['آموزش']);
  assert.equal(norm.savedVideos[0].priority, 0);
  assert.equal(norm.previewQueue[0].category, 'فان');
  assert.equal(norm.categoryColors['عمومی'], '#555555');
  assert.equal(norm.categoryIcons['عمومی'], '📁');
  assert.equal(norm.channelCategoryIcons['عمومی'], '📡');
});

test('videoCats, setVideoCats, previewCats & setPreviewCats restrict and deduplicate', () => {
  const sv: { id: string; categories?: string[]; category?: string } = { id: 's1' };
  assert.deepEqual(videoCats(sv), ['عمومی']);
  setVideoCats(sv, ['آموزش', 'آموزش', '']);
  assert.deepEqual(sv.categories, ['آموزش']);
  assert.equal(sv.category, 'آموزش');

  const pv: { id: string; categories?: string[]; category?: string } = { id: 'p1' };
  assert.deepEqual(previewCats(pv, 'فان'), ['فان']);
  const finalCats = setPreviewCats(pv, ['فان', 'typoCat', 'فان', 'موسیقی'], ['عمومی', 'فان', 'موسیقی']);
  assert.deepEqual(finalCats, ['فان', 'موسیقی']);
  assert.deepEqual(pv.categories, ['فان', 'موسیقی']);
  assert.equal(pv.category, 'فان');
});

test('chunkArray splits large lists accurately', () => {
  const arr = Array.from({ length: 130 }, (_, i) => i);
  const chunks = chunkArray(arr, 60);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 60);
  assert.equal(chunks[2].length, 10);
});

test('sanitizeSyncItem strips undefined values and caps strings/arrays cleanly', () => {
  const sanitized = sanitizeSyncItem({
    id: 'v1',
    title: 'A'.repeat(700),
    und: undefined,
    categories: Array.from({ length: 60 }, (_, i) => `c${i}`),
    priority: 4,
  });
  assert.equal((sanitized.title as string).length, 600);
  assert.equal('und' in sanitized, false);
  assert.equal((sanitized.categories as string[]).length, 50);
  assert.equal(sanitized.priority, 4);
});

test('filterPlaylists filters and sorts by query, priority, imported status, and count', () => {
  const playlists = [
    { id: 'PL1', title: 'Alpha Course', channel: 'Academy', priority: 2, count: 12, addedAt: '2026-01-01T00:00:00Z' },
    { id: 'PL2', title: 'Beta Mix', channel: 'MusicLab', priority: 8, count: 40, importedAt: '2026-01-03T00:00:00Z', addedAt: '2026-01-02T00:00:00Z' },
  ];
  assert.deepEqual(
    filterPlaylists(playlists, { status: 'imp', sort: 'newest' }).map(p => p.id),
    ['PL2']
  );
  assert.deepEqual(
    filterPlaylists(playlists, { query: 'alpha', status: 'notimp' }).map(p => p.id),
    ['PL1']
  );
  assert.deepEqual(
    filterPlaylists(playlists, { sort: 'count' }).map(p => p.id),
    ['PL2', 'PL1']
  );
});

test('buildSyncPayload & reconstructAppDataFromCloud roundtrip large libraries and enforce limits', () => {
  const saved = Array.from({ length: 405 }, (_, i) => ({
    id: `vid_${i}`,
    title: `Title ${i}`,
    categories: i % 2 === 0 ? ['فان'] : ['عمومی'],
    priority: i % 10,
  }));
  const progress: Record<string, number> = {};
  for (let i = 0; i < 1600; i++) progress[`vid_${i}`] = 50;

  const appState: Record<string, unknown> = {
    version: '2.1',
    categories: ['عمومی', 'فان'],
    categoryColors: { 'عمومی': '#555555', 'فان': '#fb8c00' },
    categoryIcons: { 'عمومی': '📁', 'فان': '😂' },
    lastCategory: 'فان',
    activeQueue: 'q1',
    savedVideos: saved,
    previewQueue: [{ id: 'pv_1', title: 'PV 1', categories: ['فان'], priority: 2 }],
    playlists: [{ id: 'PL1234567890', title: 'My PL', count: 5 }],
    watchProgress: progress,
    queues: [{ id: 'q1', name: 'اصلی', items: [{ id: 'vid_0', title: 'Title 0' }] }],
  };

  const payload = buildSyncPayload(appState as Partial<AppData>, 'user123', 42);
  assert.equal(payload.meta.syncRevision, 42);
  assert.equal(payload.meta.categoryIcons['فان'], '😂');

  const savedBuckets = payload.buckets.filter(b => b.doc.kind === 'saved');
  const progBuckets = payload.buckets.filter(b => b.doc.kind === 'progress');
  assert.equal(savedBuckets.length, 3);
  assert.equal(savedBuckets[0].doc.items.length, 200);
  assert.equal(progBuckets.length, 2);
  assert.equal(Object.keys(progBuckets[0].doc.progressMap).length, 1500);

  const rebuilt = reconstructAppDataFromCloud(
    payload.meta,
    payload.buckets.map(b => b.doc)
  );
  assert.equal(rebuilt.savedVideos.length, 405);
  assert.equal(rebuilt.previewQueue.length, 1);
  assert.equal(rebuilt.playlists.length, 1);
  assert.equal(rebuilt.queues[0].items.length, 1);
  assert.equal(Object.keys(rebuilt.watchProgress).length, 1600);
  assert.equal(rebuilt.categoryIcons['فان'], '😂');
});

test('mergeLibraryStates merges categories, icons, videos, queues, and max progress without data loss', () => {
  const local = {
    categories: ['عمومی', 'گیم'],
    categoryColors: { 'گیم': '#1e88e5' },
    categoryIcons: { 'گیم': '🎮' },
    savedVideos: [{ id: 'v1', categories: ['گیم'] }, { id: 'vLocal', categories: ['عمومی'] }],
    previewQueue: [{ id: 'pOnly' }, { id: 'vCloud' }],
    watchProgress: { v1: 80 },
    queues: [{ id: 'q1', name: 'اصلی', items: [{ id: 'vLocal' }] }],
  };
  const cloud = {
    categories: ['عمومی', 'فان'],
    categoryColors: { 'فان': '#fb8c00' },
    categoryIcons: { 'فان': '😂' },
    savedVideos: [{ id: 'v1', categories: ['فان'] }, { id: 'vCloud', categories: ['فان'] }],
    previewQueue: [{ id: 'pCloud' }],
    watchProgress: { v1: 30, vCloud: 100 },
    queues: [{ id: 'q1', name: 'اصلی', items: [{ id: 'vCloud' }] }],
  };
  const merged = mergeLibraryStates(local as unknown as Partial<AppData>, cloud as unknown as Partial<AppData>);
  assert.deepEqual(merged.categories, ['عمومی', 'فان', 'گیم']);
  assert.equal(merged.categoryIcons['فان'], '😂');
  assert.equal(merged.categoryIcons['گیم'], '🎮');
  assert.equal(merged.savedVideos.length, 3);
  const v1 = merged.savedVideos.find(x => x.id === 'v1');
  assert.ok(v1);
  assert.deepEqual((v1.categories || []).slice().sort(), ['فان', 'گیم'].sort());
  assert.deepEqual(merged.previewQueue.map(x => x.id), ['pCloud', 'pOnly']);
  assert.equal(merged.watchProgress.v1, 80);
  assert.equal(merged.watchProgress.vCloud, 100);
  assert.equal(merged.queues[0].items.length, 2);
});

test('extractTakeoutIds parses Google Takeout JSON quickly', () => {
  const json = JSON.stringify([
    { titleUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    { titleUrl: 'https://music.youtube.com/watch?v=9bZkp7q19f0&feature=share' },
    { titleUrl: 'https://www.google.com/' },
    {},
  ]);
  assert.deepEqual(extractTakeoutIds(json), ['dQw4w9WgXcQ', '9bZkp7q19f0']);
});

test('computeCategoryCounts counts multi-category videos accurately', () => {
  const counts = computeCategoryCounts([
    { categories: ['عمومی', 'موسیقی'] },
    { category: 'موسیقی' },
  ]);
  assert.equal(counts.get('عمومی'), 1);
  assert.equal(counts.get('موسیقی'), 2);
});

test('filterVideos supports channelFilter and live queryText (title & channel)', () => {
  const list = [
    { id: '1', title: 'تحلیل بازار طلا و دلار', channel: 'BPlus Podcast', priority: 3 },
    { id: '2', title: 'پادکست تاریخ معاصر', channel: 'BPlus Podcast', priority: 1 },
    { id: '3', title: 'آموزش سرمایه گذاری در بورس', channel: 'EconChannel', priority: 5 },
  ];
  assert.deepEqual(
    filterVideos(list, '', 'all', {}, 'all', 'BPlus Podcast', '').map(v => v.id),
    ['1', '2']
  );
  assert.deepEqual(
    filterVideos(list, '', 'all', {}, 'all', 'all', 'طلا').map(v => v.id),
    ['1']
  );
  assert.deepEqual(
    filterVideos(list, '', 'all', {}, 'all', 'BPlus Podcast', 'تاریخ').map(v => v.id),
    ['2']
  );
  assert.deepEqual(
    filterVideos(list, '', 'all', {}, 'all', 'all', 'econ').map(v => v.id),
    ['3']
  );
});

test('computeChannelCounts tallies channel video counts sorted by frequency', () => {
  const counts = computeChannelCounts([
    { channel: 'BPlus Podcast' },
    { channel: 'EconLab' },
    { channel: 'BPlus Podcast' },
    { channel: '' },
  ]);
  assert.deepEqual(counts, [
    { name: 'BPlus Podcast', count: 2 },
    { name: 'EconLab', count: 1 },
  ]);
});

test('parseChannelsInput handles channel IDs, @handles, custom URLs, and plain names', () => {
  const parsed = parseChannelsInput(`
    https://www.youtube.com/@BPlusPodcast
    https://www.youtube.com/channel/UC1234567890abcdefghij
    @bpluspodcast
    Bloomberg Originals
  `);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].handle, '@BPlusPodcast');
  assert.equal(parsed[1].channelId, 'UC1234567890abcdefghij');
  assert.equal(parsed[2].name, 'Bloomberg Originals');
});

test('parseTakeoutSubscriptions parses CSV and JSON channel exports', () => {
  const csv = 'Channel Id,Channel Url,Channel Title\nUCabc12345678901234567,http://www.youtube.com/channel/UCabc12345678901234567,"BPlus Podcast"\nUCxyz12345678901234567,http://www.youtube.com/channel/UCxyz12345678901234567,Econ Daily';
  const fromCsv = parseTakeoutSubscriptions(csv);
  assert.equal(fromCsv.length, 2);
  assert.equal(fromCsv[0].name, 'BPlus Podcast');
  assert.equal(fromCsv[1].channelId, 'UCxyz12345678901234567');

  const json = JSON.stringify([
    { snippet: { title: 'TechTalk', resourceId: { channelId: 'UCtech12345678901234' } } },
  ]);
  const fromJson = parseTakeoutSubscriptions(json);
  assert.equal(fromJson.length, 1);
  assert.equal(fromJson[0].name, 'TechTalk');
});

test('filterChannels filters by category/query and sorts properly', () => {
  const channels = [
    { id: 'c1', name: 'BPlus', categories: ['پادکست'], priority: 2, addedAt: '2026-01-01T00:00:00Z' },
    { id: 'c2', name: 'MarketWatch', categories: ['اقتصاد', 'بازار'], priority: 8, addedAt: '2026-01-02T00:00:00Z' },
  ];
  assert.deepEqual(
    filterChannels(channels, { category: 'اقتصاد', query: 'market' }).map(c => c.id),
    ['c2']
  );
  assert.deepEqual(
    filterChannels(channels, { category: 'all', sort: 'priority_desc' }).map(c => c.id),
    ['c2', 'c1']
  );
});

test('buildSyncPayload, reconstructAppDataFromCloud, and mergeLibraryStates preserve channels and channelCategories', () => {
  const local = {
    channelCategories: ['عمومی', 'اقتصاد'],
    channelCategoryColors: { 'اقتصاد': '#1e88e5' },
    channelCategoryIcons: { 'اقتصاد': '📈' },
    channels: [{ id: 'uc_1', name: 'Econ Channel', categories: ['اقتصاد'], channelId: 'UC1' }],
    savedVideos: [{ id: 'v1', title: 'Gold', channel: 'Econ Channel', categories: ['عمومی'] }],
  };
  const payload = buildSyncPayload(local as unknown as Partial<AppData>, 'owner1', 7);
  const rebuilt = reconstructAppDataFromCloud(payload.meta, payload.buckets.map(b => b.doc));
  assert.deepEqual(rebuilt.channelCategories, ['عمومی', 'اقتصاد']);
  assert.equal(rebuilt.channelCategoryIcons['اقتصاد'], '📈');
  assert.equal(rebuilt.channels.length, 1);
  assert.equal(rebuilt.channels[0].name, 'Econ Channel');

  const remote = {
    channelCategories: ['عمومی', 'پادکست'],
    channels: [
      { id: 'uc_1', name: 'Econ Channel', categories: ['پادکست'], thumb: 'https://img/a.jpg' },
      { id: 'h_@bplus', name: 'BPlus', categories: ['پادکست'] },
    ],
    savedVideos: [{ id: 'v1', title: 'Gold', categories: ['عمومی'] }],
  };
  const merged = mergeLibraryStates(local as unknown as Partial<AppData>, remote as unknown as Partial<AppData>);
  assert.deepEqual(merged.channelCategories, ['عمومی', 'پادکست', 'اقتصاد']);
  assert.equal(merged.channels.length, 2);
  const ch1 = merged.channels.find(x => x.id === 'uc_1');
  assert.ok(ch1);
  assert.deepEqual((ch1.categories || []).slice().sort(), ['اقتصاد', 'پادکست'].sort());
  assert.equal(ch1.channelId, 'UC1');
  assert.equal(ch1.thumb, 'https://img/a.jpg');
  const v1 = merged.savedVideos.find(x => x.id === 'v1');
  assert.ok(v1);
  assert.equal(v1.channel, 'Econ Channel');
});

test('formatViews formats compact numbers and handles missing values', () => {
  assert.equal(formatViews(null), '');
  assert.equal(formatViews(undefined), '');
  assert.equal(formatViews(0), '0');
  assert.equal(formatViews(850), '850');
  assert.equal(formatViews(1400), '1.4K');
  assert.equal(formatViews(12400), '12K');
  assert.equal(formatViews(1500000), '1.5M');
  assert.equal(formatViews(2000000000), '2B');
});

test('sortVideos sorts by views_desc and views_asc placing unknown viewCount last', () => {
  const list = [
    { id: 'v_none', title: 'No Views' },
    { id: 'v_low', title: 'Low', viewCount: 450 },
    { id: 'v_high', title: 'High', viewCount: 2400000 },
    { id: 'v_mid', title: 'Mid', viewCount: 18500 },
  ];
  assert.deepEqual(
    sortVideos(list, 'views_desc').map(v => v.id),
    ['v_high', 'v_mid', 'v_low', 'v_none']
  );
  assert.deepEqual(
    sortVideos(list, 'views_asc').map(v => v.id),
    ['v_low', 'v_mid', 'v_high', 'v_none']
  );
});

test('mergeLibraryStates enforces deletedLog tombstones, supports re-add, and takes max viewCount', () => {
  const delTs = Date.parse('2026-06-01T12:00:00Z');
  const olderIso = '2026-06-01T10:00:00Z';
  const newerIso = '2026-06-01T15:00:00Z';

  const deviceA = {
    savedVideos: [{ id: 'vid_keep', title: 'Keep', viewCount: 1000, addedAt: olderIso }],
    previewQueue: [],
    deletedLog: { 'v:vid_del': delTs, 'pv:vid_keep': delTs },
  };
  const remoteGist = {
    savedVideos: [
      { id: 'vid_del', title: 'Deleted On A', addedAt: olderIso },
      { id: 'vid_keep', title: 'Keep', viewCount: 5500, addedAt: olderIso },
    ],
    previewQueue: [
      { id: 'vid_keep', title: 'Keep Duplicate In Preview', extractedAt: olderIso },
      { id: 'vid_pv_only', title: 'Fresh Preview', extractedAt: olderIso },
    ],
    deletedLog: {},
  };

  const merged = mergeLibraryStates(deviceA as unknown as Partial<AppData>, remoteGist as unknown as Partial<AppData>);
  assert.deepEqual(merged.savedVideos.map(v => v.id), ['vid_keep']);
  assert.equal(merged.savedVideos[0].viewCount, 5500);
  assert.deepEqual(merged.previewQueue.map(v => v.id), ['vid_pv_only']);
  assert.equal(merged.deletedLog['v:vid_del'], delTs);

  const reAddedRemote = {
    savedVideos: [{ id: 'vid_del', title: 'Re-Added', addedAt: newerIso }],
    deletedLog: {},
  };
  const afterReAdd = mergeLibraryStates(merged, reAddedRemote as unknown as Partial<AppData>);
  assert.ok(afterReAdd.savedVideos.some(v => v.id === 'vid_del'));
});

test('buildSyncPayload and reconstructAppDataFromCloud roundtrip deletedLog and viewCount', () => {
  const state = {
    savedVideos: [{ id: 'v1', title: 'Video 1', viewCount: 98765, categories: ['عمومی'] }],
    deletedLog: { 'v:old1': 1700000000000, 'pl:PLold': 1700000001000 },
  };
  const payload = buildSyncPayload(state as unknown as Partial<AppData>, 'owner1', 9);
  assert.ok(payload.buckets.some(b => b.doc.kind === 'deleted'));
  const rebuilt = reconstructAppDataFromCloud(payload.meta, payload.buckets.map(b => b.doc));
  assert.equal(rebuilt.savedVideos[0].viewCount, 98765);
  assert.equal(rebuilt.deletedLog['v:old1'], 1700000000000);
  assert.equal(rebuilt.deletedLog['pl:PLold'], 1700000001000);
});

test('normSearchText and searchLibraryAll find Persian/Arabic variants across Archive, Preview, Queues, Playlists, and Channels', () => {
  assert.equal(normSearchText('بلك\u200cفرايدي'), 'بلکفرایدی');
  assert.equal(normSearchText('تخفیف بلک فرایدی'), 'تخفیف بلک فرایدی');

  const data = {
    savedVideos: [
      { id: 'sv1', title: 'راهنمای خرید بلک فرایدی ۲۰۲۶', channel: 'TechShop', categories: ['خرید'] },
      { id: 'sv2', title: 'آموزش پایتون مقدماتی', channel: 'CodeLab', categories: ['آموزش'] },
    ],
    previewQueue: [
      { id: 'pv1', title: 'بلک فرایدی آمازون و تخفیف‌ها', channel: 'NegarNour', batch: '2026-11-20' },
    ],
    queues: [
      { id: 'q1', name: 'صف اصلی', items: [{ id: 'qv1', title: 'بهترین گوشی های بلک فرایدی' }] },
    ],
    playlists: [
      { id: 'PL1234567890', title: 'لیست خرید بلک فرایدی' },
    ],
    channels: [
      { id: 'ch1', name: 'Negarnour', handle: '@Negarnour', categories: ['فرهنگی'] },
    ],
  };

  const hits = searchLibraryAll(data as unknown as Partial<AppData>, 'بلك فرايدي');
  assert.equal(hits.length, 4);
  assert.equal(hits[0].item.id, 'pv1');
  assert.equal(hits[0].kind, 'preview');
  assert.ok(hits.some(h => h.kind === 'saved' && h.item.id === 'sv1'));
  assert.ok(hits.some(h => h.kind === 'queue' && h.item.id === 'qv1'));
  assert.ok(hits.some(h => h.kind === 'playlist' && h.item.id === 'PL1234567890'));

  const chHits = searchLibraryAll(data as unknown as Partial<AppData>, 'negar');
  assert.ok(chHits.some(h => h.kind === 'channel' && h.item.id === 'ch1'));
  assert.ok(chHits.some(h => h.kind === 'preview' && h.item.id === 'pv1'));
});

test('ytHelpers parseChannelPageMeta extracts channel og:image, title, and UC id', () => {
  const sampleHtml = `
    <html><head>
      <link rel="canonical" href="https://www.youtube.com/channel/UC1234567890abcdefg">
      <meta property="og:title" content="Negarnour - YouTube">
      <meta property="og:image" content="https://yt3.googleusercontent.com/ytc/avatar123=s900-c-k-c0x00ffffff-no-rj">
    </head></html>
  `;
  const meta = parseChannelPageMeta(sampleHtml);
  assert.ok(meta);
  assert.equal(meta.name, 'Negarnour');
  assert.equal(meta.channelId, 'UC1234567890abcdefg');
  assert.equal(meta.thumb, 'https://yt3.googleusercontent.com/ytc/avatar123=s900-c-k-c0x00ffffff-no-rj');
});

test('ytHelpers buildDownloadOptions & filename utilities build sorted multi-quality MP4 + MP3/M4A choices', () => {
  assert.equal(formatFileSize(1572864), '1.5 MB');
  assert.equal(safeDownloadFilename('تست: ویدیو/جدید?', 'mp4'), 'تست ویدیو جدید.mp4');
  assert.equal(safeAsciiFilename('My: Video?', 'mp4'), 'My_ Video.mp4');

  const opts = buildDownloadOptions([
    { itag: 18, qualityLabel: '360p', mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', hasVideo: true, hasAudio: true, contentLength: 10_000_000 },
    { itag: 136, qualityLabel: '720p', mimeType: 'video/mp4; codecs="avc1.4d401f"', hasVideo: true, hasAudio: false, bitrate: 1_500_000, contentLength: 25_000_000 },
    { itag: 137, qualityLabel: '1080p', mimeType: 'video/mp4; codecs="avc1.640028"', hasVideo: true, hasAudio: false, bitrate: 3_000_000, contentLength: 50_000_000 },
    { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', hasVideo: false, hasAudio: true, bitrate: 128000, contentLength: 4_000_000 },
  ]);

  assert.equal(opts[0].quality, '360p');
  assert.equal(opts[0].mode, 'direct');
  assert.equal(opts[0].isDefaultRecommended, true);
  assert.equal(opts[1].quality, '1080p');
  assert.equal(opts[1].mode, 'mux');
  assert.equal(opts[1].audioItag, 140);
  assert.equal(opts[2].quality, '720p');
  assert.equal(opts[2].mode, 'mux');
  assert.equal(opts[3].mode, 'mp3');
  assert.equal(opts[4].ext, 'm4a');
});

test('ytHelpers parseViewCountFromHtml and parseVideoMetaFromHtml extract view counts when Innertube blocks', () => {
  const html = `
    <html><head>
      <meta itemprop="interactionCount" content="343">
      <meta property="og:title" content="شنبه شبا با سینا - YouTube">
      <link itemprop="url" href="https://www.youtube.com/channel/UCabc123456789012345">
    </head>
    <script>var x = {"viewCount":"343","ownerChannelName":"Sina Valiollah","channelId":"UCabc123456789012345"};</script></html>
  `;
  assert.equal(parseViewCountFromHtml(html), 343);
  const meta = parseVideoMetaFromHtml(html);
  assert.equal(meta.viewCount, 343);
  assert.equal(meta.title, 'شنبه شبا با سینا');
  assert.equal(meta.channel, 'Sina Valiollah');
  assert.equal(meta.channelId, 'UCabc123456789012345');

  const compactHtml = `<script>var r={"videoViewCountRenderer":{"viewCount":{"simpleText":"1,420 views"}}};</script>`;
  assert.equal(parseViewCountFromHtml(compactHtml), 1420);
});

test('ytHelpers normalizeCookieHeader converts Netscape cookies.txt and preserves raw Cookie header', () => {
  assert.equal(normalizeCookieHeader('HSID=abc; SSID=xyz;'), 'HSID=abc; SSID=xyz');
  const netscape = [
    '# Netscape HTTP Cookie File',
    '.youtube.com\tTRUE\t/\tTRUE\t1900000000\tSAPISID\tsapi123',
    '.google.com\tTRUE\t/\tTRUE\t1900000000\tOTHER\tignoreme',
    'www.youtube.com\tFALSE\t/\tFALSE\t1900000000\tPREF\ttz=UTC',
  ].join('\n');
  assert.equal(normalizeCookieHeader(netscape), 'SAPISID=sapi123; PREF=tz=UTC');
});

test('parseUnifiedLinks classifies videos, shorts, channels, and playlists in one pass', () => {
  const input = `
    https://www.youtube.com/watch?v=gWaLa2Ac12U
    https://www.youtube.com/shorts/abcdefghijk
    https://www.youtube.com/@MKBHD
    https://www.youtube.com/playlist?list=PL123456789012
    @veritasium
  `;
  const res = parseUnifiedLinks(input);
  assert.equal(res.videos.length, 2);
  assert.equal(res.videos[0].id, 'gWaLa2Ac12U');
  assert.equal(res.videos[0].short, false);
  assert.equal(res.videos[1].id, 'abcdefghijk');
  assert.equal(res.videos[1].short, true);
  assert.equal(res.channels.length, 2);
  assert.equal(res.playlists.length, 1);
  assert.equal(res.playlists[0].id, 'PL123456789012');
});

test('pruneDeletedItems & reconstructAppDataFromCloud never resurrect deleted videos or preview items', () => {
  const delTs = Date.parse('2026-06-10T12:00:00Z');
  const oldAdded = '2026-06-10T10:00:00Z';
  const pruned = pruneDeletedItems({
    savedVideos: [{ id: 'del1', addedAt: oldAdded, priority: 0, thumbnail: '', title: 'A' }],
    previewQueue: [{ id: 'pvDel', extractedAt: oldAdded, priority: 0, thumbnail: '', title: 'B' }],
    deletedLog: { 'v:del1': delTs, 'pv:pvDel': delTs },
  } as unknown as AppData);
  assert.equal(pruned.savedVideos.length, 0);
  assert.equal(pruned.previewQueue.length, 0);

  const rebuilt = reconstructAppDataFromCloud(
    { categories: ['عمومی'], lastCategory: 'عمومی' },
    [
      { kind: 'saved', bucketIndex: 0, items: [{ id: 'del1', title: 'Stale', addedAt: oldAdded }] },
      { kind: 'deleted', bucketIndex: 0, items: [{ id: 'v:del1', ts: delTs }] },
    ]
  );
  assert.equal(rebuilt.savedVideos.length, 0);
});

test('reorderListItem moves elements safely without mutation', () => {
  const orig = ['عمومی', 'تکنولوژی', 'فان', 'اقتصاد'];
  const moved = reorderListItem(orig, 3, 1);
  assert.deepEqual(moved, ['عمومی', 'اقتصاد', 'تکنولوژی', 'فان']);
  assert.deepEqual(orig, ['عمومی', 'تکنولوژی', 'فان', 'اقتصاد']);
});

test('groupPreviewBatches flattens priority and views sorting in auto mode and honors flat/by_day overrides', () => {
  const vids = [
    { id: 'v1', batch: '2026-12-01', viewCount: 500, priority: 2 },
    { id: 'v2', batch: '2026-12-02', viewCount: 9000, priority: 8 },
    { id: 'v3', batch: '2026-12-01', viewCount: 1500, priority: 5 },
  ];

  // auto + views_desc or priority_desc -> single global flat group
  const autoViews = groupPreviewBatches(sortVideos(vids, 'views_desc'), 'views_desc', 'auto');
  assert.equal(autoViews.length, 1);
  assert.equal(autoViews[0][0], '');
  assert.deepEqual(autoViews[0][1].map(v => v.id), ['v2', 'v3', 'v1']);

  const autoPri = groupPreviewBatches(sortVideos(vids, 'priority_asc'), 'priority_asc', 'auto');
  assert.equal(autoPri.length, 1);
  assert.equal(autoPri[0][0], '');
  assert.deepEqual(autoPri[0][1].map(v => v.id), ['v1', 'v3', 'v2']);

  // auto + newest -> grouped by batch
  const autoNewest = groupPreviewBatches(vids, 'newest', 'auto');
  assert.equal(autoNewest.length, 2);
  assert.equal(autoNewest[0][0], '2026-12-01');
  assert.equal(autoNewest[1][0], '2026-12-02');

  // by_day override + views_desc -> stays grouped by batch while keeping sorted order inside each batch
  const byDayViews = groupPreviewBatches(sortVideos(vids, 'views_desc'), 'views_desc', 'by_day');
  assert.equal(byDayViews.length, 2);
  assert.equal(byDayViews[0][0], '2026-12-02');
  assert.equal(byDayViews[1][0], '2026-12-01');
  assert.deepEqual(byDayViews[1][1].map(v => v.id), ['v3', 'v1']);

  // flat override + newest -> single flat group
  const flatNewest = groupPreviewBatches(vids, 'newest', 'flat');
  assert.equal(flatNewest.length, 1);
  assert.equal(flatNewest[0][0], '');
});

test('computeDeletionTs, safeReaddIso, and mergeTombstones prevent clock-skewed resurrection during auto-sync', () => {
  const futureItem = {
    id: 'skew_vid',
    title: 'Future Added Video',
    addedAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  };
  const delTs = computeDeletionTs(futureItem, 0);
  assert.ok(delTs > Date.parse(futureItem.addedAt));

  // Simulate remote cloud/Gist copy still holding the futureItem from before deletion
  const staleRemote = {
    savedVideos: [futureItem, { id: 'keep_vid', title: 'Keep', addedAt: '2026-01-01T00:00:00Z' }],
    deletedLog: {},
  } as unknown as AppData;

  const localAfterDelete = {
    savedVideos: [{ id: 'keep_vid', title: 'Keep', addedAt: '2026-01-01T00:00:00Z' }],
    deletedLog: { 'v:skew_vid': delTs },
  } as unknown as AppData;

  const merged = mergeLibraryStates(localAfterDelete, staleRemote);
  assert.deepEqual(merged.savedVideos.map(v => v.id), ['keep_vid']);

  // Also test mergeTombstones directly against equal-millisecond deletion timestamps
  const equalTs = Date.parse('2026-12-01T00:00:00.000Z');
  const eqState = mergeTombstones(
    { savedVideos: [{ id: 'eq_vid', title: 'Eq', addedAt: '2026-12-01T00:00:00.000Z' }], deletedLog: {} } as unknown as AppData,
    { deletedLog: { 'v:eq_vid': equalTs } }
  );
  assert.equal(eqState.savedVideos.length, 0);

  // Explicit intentional re-add produces a timestamp strictly greater than delTs
  const readdIso = safeReaddIso(delTs);
  assert.ok(Date.parse(readdIso) > delTs);
  const readded = pruneDeletedItems({
    savedVideos: [{ id: 'skew_vid', title: 'Readded', addedAt: readdIso, priority: 0, thumbnail: '' }],
    deletedLog: { 'v:skew_vid': delTs },
  } as unknown as AppData);
  assert.equal(readded.savedVideos.length, 1);
});

test('reconcileGistSyncState propagates deletions both ways across devices, prevents clock-skew resurrection, and skips redundant remote writes', () => {
  const futureAddedIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const baseState = normalizeAppData({
    savedVideos: [
      { id: 'v_shared', title: 'Shared', addedAt: futureAddedIso, priority: 0, thumbnail: '' },
      { id: 'v_keep', title: 'Keep', addedAt: '2026-12-01T10:00:00.000Z', priority: 0, thumbnail: '' },
    ],
    previewQueue: [
      { id: 'pv_shared', title: 'Preview Shared', extractedAt: '2026-12-01T10:00:00.000Z', priority: 0, thumbnail: '' },
    ],
    deletedLog: {},
  });
  const baseKnown = extractKnownItemsSnapshot(baseState);

  // 1. Device A deletes v_shared locally (even with older local clock) while Remote Gist still has v_shared with futureAddedIso
  const deviceAAfterDelete = normalizeAppData({
    savedVideos: [{ id: 'v_keep', title: 'Keep', addedAt: '2026-12-01T10:00:00.000Z', priority: 0, thumbnail: '' }],
    previewQueue: [{ id: 'pv_shared', title: 'Preview Shared', extractedAt: '2026-12-01T10:00:00.000Z', priority: 0, thumbnail: '' }],
    deletedLog: { 'v:v_shared': Date.now() - 1000 },
  });
  const resA = reconcileGistSyncState(deviceAAfterDelete, baseState, baseKnown);
  assert.equal(resA.needsRemoteWrite, true);
  assert.deepEqual(resA.merged.savedVideos.map(v => v.id), ['v_keep']);
  assert.ok((resA.merged.deletedLog['v:v_shared'] || 0) >= Date.parse(futureAddedIso));

  // 2. Device B polls the updated Gist (resA.merged) -> Device B removes v_shared automatically and does NOT write back
  const resB = reconcileGistSyncState(baseState, resA.merged, baseKnown);
  assert.deepEqual(resB.merged.savedVideos.map(v => v.id), ['v_keep']);
  assert.equal(resB.needsRemoteWrite, false);

  // 3. Even if Remote dropped an item without an explicit deletedLog tombstone, 3-way baseKnown removes it on Device A
  const remoteDroppedWithoutLog = normalizeAppData({
    savedVideos: [{ id: 'v_keep', title: 'Keep', addedAt: '2026-12-01T10:00:00.000Z', priority: 0, thumbnail: '' }],
    previewQueue: [],
    deletedLog: {},
  });
  const res3Way = reconcileGistSyncState(baseState, remoteDroppedWithoutLog, baseKnown);
  assert.deepEqual(res3Way.merged.savedVideos.map(v => v.id), ['v_keep']);
  assert.equal(res3Way.merged.previewQueue.length, 0);
  assert.ok((res3Way.merged.deletedLog['v:v_shared'] || 0) > 0);
  assert.ok((res3Way.merged.deletedLog['pv:pv_shared'] || 0) > 0);

  // 4. Fingerprint stability regardless of deletedLog key insertion order
  const fp1 = computeLibraryFingerprint({ deletedLog: { a: 1, b: 2 } } as unknown as Partial<AppData>);
  const fp2 = computeLibraryFingerprint({ deletedLog: { b: 2, a: 1 } } as unknown as Partial<AppData>);
  assert.equal(fp1, fp2);
});

test('queue and queue-item deletion sync works across merge, Firestore roundtrip, and Gist 3-way reconciliation', () => {
  const baseQueuedIso = '2026-12-01T10:00:00.000Z';
  const futureQueuedIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const baseState = normalizeAppData({
    activeQueue: 'qmain',
    queues: [
      {
        id: 'qmain',
        name: 'صف اصلی',
        createdAt: '2026-12-01T09:00:00.000Z',
        items: [
          { id: 'q_del', title: 'Queued Delete', addedAt: '2026-11-01T00:00:00.000Z', queuedAt: futureQueuedIso, priority: 0, thumbnail: '' },
          { id: 'q_keep', title: 'Queued Keep', addedAt: '2026-11-01T00:00:00.000Z', queuedAt: baseQueuedIso, priority: 0, thumbnail: '' },
        ],
      },
      {
        id: 'q2',
        name: 'لیست دوم',
        createdAt: '2026-12-01T09:30:00.000Z',
        items: [
          { id: 'q2_v1', title: 'Q2 V1', addedAt: baseQueuedIso, queuedAt: baseQueuedIso, priority: 0, thumbnail: '' },
        ],
      },
    ],
    deletedLog: {},
  });
  const baseKnown = extractKnownItemsSnapshot(baseState);
  assert.equal(baseKnown.qi?.['qmain::q_del'], futureQueuedIso);
  assert.equal(baseKnown.q?.['q2'], '2026-12-01T09:30:00.000Z');

  // Device A removes q_del from qmain (with older local clock!) and deletes queue q2
  const qiDelTs = computeDeletionTs({ addedAt: queueItemTsStr(baseState.queues[0].items[0]) }, 0, Date.now() - 1000);
  const q2DelTs = computeDeletionTs({ addedAt: baseState.queues[1].createdAt }, 0, Date.now() - 1000);
  const deviceAAfterDelete = normalizeAppData({
    activeQueue: 'qmain',
    queues: [
      {
        id: 'qmain',
        name: 'صف اصلی',
        createdAt: '2026-12-01T09:00:00.000Z',
        items: [
          { id: 'q_keep', title: 'Queued Keep', addedAt: '2026-11-01T00:00:00.000Z', queuedAt: baseQueuedIso, priority: 0, thumbnail: '' },
        ],
      },
    ],
    deletedLog: {
      'qi:qmain:q_del': Date.now() - 500, // stale local clock before futureQueuedIso!
      'q:q2': q2DelTs,
      'qi:q2:q2_v1': qiDelTs,
    },
  });

  // 1. Gist reconciliation protects Device A's deletion against clock-skewed baseState
  const resA = reconcileGistSyncState(deviceAAfterDelete, baseState, baseKnown);
  assert.equal(resA.needsRemoteWrite, true);
  assert.equal(resA.merged.queues.length, 1);
  assert.deepEqual(resA.merged.queues[0].items.map(x => x.id), ['q_keep']);
  assert.ok((resA.merged.deletedLog['qi:qmain:q_del'] || 0) >= Date.parse(futureQueuedIso));

  // 2. Device B polls updated Gist -> removes q_del and q2 cleanly without writing back
  const resB = reconcileGistSyncState(baseState, resA.merged, baseKnown);
  assert.equal(resB.merged.queues.length, 1);
  assert.deepEqual(resB.merged.queues[0].items.map(x => x.id), ['q_keep']);
  assert.equal(resB.needsRemoteWrite, false);

  // 3. Firestore buildSyncPayload -> reconstructAppDataFromCloud roundtrip preserves queue tombstones & createdAt
  const { meta, buckets } = buildSyncPayload(resA.merged, 'uid_test', 5);
  const cloudReconstructed = reconstructAppDataFromCloud(meta, buckets.map(b => b.doc));
  assert.equal(cloudReconstructed.queues.length, 1);
  assert.equal(cloudReconstructed.queues[0].createdAt, '2026-12-01T09:00:00.000Z');
  assert.deepEqual(cloudReconstructed.queues[0].items.map(x => x.id), ['q_keep']);

  // Merging cloudReconstructed with stale pre-delete Device B does NOT resurrect q_del or q2
  const mergedWithStale = mergeLibraryStates(cloudReconstructed, baseState);
  assert.equal(mergedWithStale.queues.length, 1);
  assert.deepEqual(mergedWithStale.queues[0].items.map(x => x.id), ['q_keep']);

  // 4. Re-adding q_del intentionally later with safeReaddIso succeeds and stays in queue
  const readdTs = safeReaddIso(resA.merged.deletedLog['qi:qmain:q_del']);
  const afterReadd = pruneDeletedItems({
    ...resA.merged,
    deletedLog: { ...resA.merged.deletedLog },
    queues: [
      {
        ...resA.merged.queues[0],
        items: [
          ...resA.merged.queues[0].items,
          { id: 'q_del', title: 'Readded', addedAt: '2026-11-01T00:00:00.000Z', queuedAt: readdTs, priority: 0, thumbnail: '' },
        ],
      },
    ],
  } as unknown as AppData);
  assert.deepEqual(afterReadd.queues[0].items.map(x => x.id), ['q_keep', 'q_del']);
});

test('filterAndSortCategories filters empty/non-empty/preview categories and sorts by count', () => {
  const cats = ['عمومی', 'خالی', 'پرفیلم', 'موقت'];
  const saved = new Map<string, number>([
    ['عمومی', 2],
    ['پرفیلم', 15],
    ['موقت', 1],
  ]);
  const preview = new Map<string, number>([
    ['عمومی', 1],
    ['موقت', 20],
  ]);

  assert.deepEqual(
    filterAndSortCategories(cats, saved, preview, { filter: 'all', sort: 'count_desc' }),
    ['پرفیلم', 'عمومی', 'موقت', 'خالی']
  );
  assert.deepEqual(
    filterAndSortCategories(cats, saved, preview, { filter: 'all', sort: 'total_desc' }),
    ['موقت', 'پرفیلم', 'عمومی', 'خالی']
  );
  assert.deepEqual(
    filterAndSortCategories(cats, saved, preview, { filter: 'nonempty', sort: 'manual' }),
    ['عمومی', 'پرفیلم', 'موقت']
  );
  assert.deepEqual(
    filterAndSortCategories(cats, saved, preview, { filter: 'empty', sort: 'manual' }),
    ['خالی']
  );
  assert.deepEqual(
    filterAndSortCategories(cats, saved, preview, { filter: 'has_preview', sort: 'total_desc' }),
    ['موقت', 'عمومی']
  );
  assert.deepEqual(
    filterAndSortCategories(cats, saved, preview, { query: 'فیلم' }),
    ['پرفیلم']
  );
});

test('mergeLibraryStates & reconcileGistSyncState preserve unchecked categories on channels and videos', () => {
  const tOld = Date.parse('2026-12-01T10:00:00.000Z');
  const tNew = Date.parse('2026-12-01T10:05:00.000Z');

  const chBase: { id: string; name: string; categories: string[]; catsUpdatedAt?: string } = { id: 'uc_econ', name: 'Econ Channel', categories: ['عمومی', 'اقتصاد'] };
  stampCatsUpdated(chBase, tOld);
  const svBase: { id: string; title: string; categories: string[]; catsUpdatedAt?: string } = { id: 'vid1', title: 'Analysis', categories: ['عمومی', 'تکنولوژی'] };
  stampCatsUpdated(svBase, tOld);
  const pvBase: { id: string; title: string; categories: string[]; catsUpdatedAt?: string } = { id: 'pv1', title: 'Preview Vid', categories: ['عمومی', 'فان'] };
  stampCatsUpdated(pvBase, tOld);

  const baseState = normalizeAppData({
    categories: ['عمومی', 'تکنولوژی', 'فان'],
    channelCategories: ['عمومی', 'اقتصاد'],
    channels: [chBase],
    savedVideos: [svBase],
    previewQueue: [pvBase],
  });
  const baseKnown = extractKnownItemsSnapshot(baseState);

  // User unchecks 'اقتصاد' on channel, replaces 'تکنولوژی' on saved video, unchecks 'فان' on preview video
  const chEdited: { id: string; name: string; categories: string[]; catsUpdatedAt?: string } = { id: 'uc_econ', name: 'Econ Channel', categories: ['عمومی'] };
  stampCatsUpdated(chEdited, tNew);
  const svEdited: { id: string; title: string; categories: string[]; catsUpdatedAt?: string } = { id: 'vid1', title: 'Analysis', categories: ['عمومی'] };
  stampCatsUpdated(svEdited, tNew);
  const pvEdited: { id: string; title: string; categories: string[]; catsUpdatedAt?: string } = { id: 'pv1', title: 'Preview Vid', categories: ['عمومی'] };
  stampCatsUpdated(pvEdited, tNew);

  const localEdited = normalizeAppData({
    categories: ['عمومی', 'تکنولوژی', 'فان'],
    channelCategories: ['عمومی', 'اقتصاد'],
    channels: [chEdited],
    savedVideos: [svEdited],
    previewQueue: [pvEdited],
  });

  // Direct merge against stale baseState keeps unchecked categories removed
  const merged = mergeLibraryStates(localEdited, baseState);
  assert.deepEqual(merged.channels[0].categories, ['عمومی']);
  assert.deepEqual(merged.savedVideos[0].categories, ['عمومی']);
  assert.deepEqual(merged.previewQueue[0].categories, ['عمومی']);

  // Simulated clock skew: even if edited timestamp appears earlier than stale remote's base timestamp,
  // 3-way Gist reconciliation sees remote === baseKnown and local !== baseKnown, so local uncheck wins!
  const skewedCh = { id: 'uc_econ', name: 'Econ Channel', categories: ['عمومی'], catsUpdatedAt: new Date(tOld - 60000).toISOString() };
  const skewedLocal = normalizeAppData({
    categories: ['عمومی', 'تکنولوژی', 'فان'],
    channelCategories: ['عمومی', 'اقتصاد'],
    channels: [skewedCh],
    savedVideos: [svEdited],
    previewQueue: [pvEdited],
  });
  const gistA = reconcileGistSyncState(skewedLocal, baseState, baseKnown, tNew);
  assert.equal(gistA.needsRemoteWrite, true);
  assert.deepEqual(gistA.merged.channels[0].categories, ['عمومی']);
  assert.deepEqual(gistA.merged.savedVideos[0].categories, ['عمومی']);
  assert.deepEqual(gistA.merged.previewQueue[0].categories, ['عمومی']);

  // Device B polls updated Gist -> adopts unchecked categories cleanly
  const gistB = reconcileGistSyncState(baseState, gistA.merged, baseKnown, tNew + 5000);
  assert.deepEqual(gistB.merged.channels[0].categories, ['عمومی']);
  assert.deepEqual(gistB.merged.savedVideos[0].categories, ['عمومی']);
  assert.deepEqual(gistB.merged.previewQueue[0].categories, ['عمومی']);
  assert.equal(gistB.needsRemoteWrite, false);
});

test('isFallbackVideoTitle and parseVideoMetaFromHtml extract titles reliably across YouTube HTML structures', () => {
  assert.equal(isFallbackVideoTitle('Video (ID: YAqHoN_9lXY)', 'YAqHoN_9lXY'), true);
  assert.equal(isFallbackVideoTitle('Video (YAqHoN_9lXY)', 'YAqHoN_9lXY'), true);
  assert.equal(isFallbackVideoTitle('Shorts (YAqHoN_9lXY)', 'YAqHoN_9lXY'), true);
  assert.equal(isFallbackVideoTitle('', 'YAqHoN_9lXY'), true);
  assert.equal(isFallbackVideoTitle('Apple iPhone Review 2026', 'YAqHoN_9lXY'), false);

  // Nested objects inside videoDetails (thumbnail array before title) + escaped quotes & ampersands
  const nestedHtml = `
    <html><head>
      <meta content="Ignored Fallback - YouTube" name="title">
      <title>Apple \\u0026 Tech Review - YouTube</title>
    </head>
    <script>
      var ytInitialPlayerResponse = {
        "videoDetails":{
          "videoId":"YAqHoN_9lXY",
          "lengthSeconds":"612",
          "keywords":["tech","apple"],
          "channelId":"UC1234567890abcdefghij",
          "thumbnail":{"thumbnails":[{"url":"https://i.ytimg.com/vi/YAqHoN_9lXY/hqdefault.jpg","width":480,"height":360},{"url":"https://i.ytimg.com/vi/YAqHoN_9lXY/maxres.jpg","width":1280,"height":720}]},
          "title":"اپل امسال چیکار کرد؟ \\u0026 بررسی کامل",
          "author":"Tech Show",
          "viewCount":"85420"
        }
      };
    </script></html>
  `;
  const m1 = parseVideoMetaFromHtml(nestedHtml);
  assert.equal(m1.title, 'اپل امسال چیکار کرد؟ & بررسی کامل');
  assert.equal(m1.channel, 'Tech Show');
  assert.equal(m1.channelId, 'UC1234567890abcdefghij');
  assert.equal(m1.viewCount, 85420);

  // Reversed attribute order + <title> fallback
  const metaHtml = `
    <html><head>
      <meta content="Clean Reversed Title - YouTube" name="title">
      <link content="Channel Z" itemprop="name">
    </head></html>
  `;
  const m2 = parseVideoMetaFromHtml(metaHtml);
  assert.equal(m2.title, 'Clean Reversed Title');
  assert.equal(m2.channel, 'Channel Z');
});

test('decodeHtml and decodeHtmlEntities decode decimal, hex, and named entities accurately', () => {
  assert.equal(decodeHtmlEntities('Apple&#8217;s &ldquo;2026&rdquo; &ndash; Review&hellip;'), 'Apple’s “2026” – Review…');
  assert.equal(decodeHtml('می&#x200c;خواهم &amp; دوست&#39;دارم'), "می\u200cخواهم & دوست'دارم");
  assert.equal(decodeHtml('Tom &apos;n&apos; Jerry&#160;Show'), "Tom 'n' Jerry Show");
});

test('buildYoutubeChannelUrl preserves @ handles without encoding @ as %40 and pickBestThumbnailUrl picks largest', () => {
  assert.equal(buildYoutubeChannelUrl({ handle: '@MKBHD' }), 'https://www.youtube.com/@MKBHD');
  assert.equal(buildYoutubeChannelUrl({ url: 'https://www.youtube.com/@KooroshChaichi/videos' }), 'https://www.youtube.com/@KooroshChaichi');
  assert.equal(buildYoutubeChannelUrl({ channelId: 'UCBJycsmduvYEL83R_U4JriQ' }), 'https://www.youtube.com/channel/UCBJycsmduvYEL83R_U4JriQ');
  assert.equal(buildYoutubeChannelUrl({ url: 'https://www.youtube.com/c/Veritasium' }), 'https://www.youtube.com/c/Veritasium');
  assert.equal(buildYoutubeChannelUrl({ url: 'https://evil.example.com/@foo' }), '');

  const best = pickBestThumbnailUrl([
    { url: '//yt3.ggpht.com/a=s88-c-k', width: 88, height: 88 },
    { url: 'https://yt3.googleusercontent.com/b=s900-c-k', width: 900, height: 900 },
    { url: '//yt3.ggpht.com/c=s176-c-k', width: 176, height: 176 },
  ]);
  assert.equal(best, 'https://yt3.googleusercontent.com/b=s900-c-k');
});

test('parseVideoMetaFromHtml handles apostrophe titles and long videoDetails objects past 2500 chars', () => {
  const longPad = 'x'.repeat(3200);
  const html = `
    <html><head>
      <meta data-rh="true" property="og:title" content="Apple's 2026 Review — Don't Miss It - YouTube">
      <link itemprop="name" content="O'Reilly Media">
    </head>
    <script>
      var ytInitialPlayerResponse = {
        "videoDetails": {
          "videoId": "abcDEF12345",
          "shortDescription": "${longPad}",
          "title": "Apple's 2026 Review — Don't Miss It",
          "author": "O'Reilly Media",
          "channelId": "UC0987654321abcdefghij",
          "viewCount": "123456"
        }
      };
    </script></html>
  `;
  const parsed = parseVideoMetaFromHtml(html);
  assert.equal(parsed.title, "Apple's 2026 Review — Don't Miss It");
  assert.equal(parsed.channel, "O'Reilly Media");
  assert.equal(parsed.channelId, 'UC0987654321abcdefghij');
  assert.equal(parsed.viewCount, 123456);

  // Meta-only apostrophe title must NOT truncate at apostrophe
  const metaOnly = `<html><head><meta property="og:title" content="Why I'm Leaving — Part 2 - YouTube"></head></html>`;
  assert.equal(parseVideoMetaFromHtml(metaOnly).title, "Why I'm Leaving — Part 2");
});

test('parseChannelPageMeta handles extra meta attributes, apostrophes, and embedded avatar JSON fallback', () => {
  const html = `
    <html><head>
      <meta data-test="1" property="og:image" content="https://www.youtube.com/img/desktop/yt_1200.png">
      <meta data-test="1" property="og:title" content="Mike's Tech Lab - YouTube">
      <link data-test="1" rel="canonical" href="https://www.youtube.com/channel/UC11122233344455566677">
    </head>
    <script>
      var ytInitialData = {
        "metadata": {
          "channelMetadataRenderer": {
            "title": "Mike's Tech Lab",
            "externalId": "UC11122233344455566677",
            "avatar": {
              "thumbnails": [
                {"url": "https://yt3.googleusercontent.com/real-avatar=s900-c-k", "width": 900, "height": 900}
              ]
            }
          }
        }
      };
    </script></html>
  `;
  const parsed = parseChannelPageMeta(html);
  assert.ok(parsed);
  assert.equal(parsed.name, "Mike's Tech Lab");
  assert.equal(parsed.channelId, 'UC11122233344455566677');
  assert.equal(parsed.thumb, 'https://yt3.googleusercontent.com/real-avatar=s900-c-k');
});

test('reconcileGistSyncState preserves channel category renames, deletes, color and emoji edits', () => {
  const base = normalizeAppData({
    channelCategories: ['عمومی', 'تکنولوژی', 'پادکست'],
    channelCategoryColors: { عمومی: '#555555', تکنولوژی: '#1e88e5', پادکست: '#8e24aa' },
    channelCategoryIcons: { عمومی: '📡', تکنولوژی: '💻', پادکست: '🎙️' },
    channels: [
      { id: 'c1', name: 'MKBHD', categories: ['تکنولوژی'], category: 'تکنولوژی', catsUpdatedAt: '2026-01-01T10:00:00.000Z' },
    ],
  });
  const snap = extractKnownItemsSnapshot(base);

  // Locally user renamed تکنولوژی -> فناوری, changed its color/emoji, and deleted پادکست
  const local = normalizeAppData({
    channelCategories: ['عمومی', 'فناوری'],
    channelCategoryColors: { عمومی: '#555555', فناوری: '#e53935' },
    channelCategoryIcons: { عمومی: '📡', فناوری: '🚀' },
    channels: [
      { id: 'c1', name: 'MKBHD', categories: ['فناوری'], category: 'فناوری', catsUpdatedAt: '2026-01-02T10:00:00.000Z' },
    ],
  });
  // Remote still holds old untouched base state
  const remote = JSON.parse(JSON.stringify(base));
  const res = reconcileGistSyncState(local, remote, snap, Date.parse('2026-01-02T10:05:00.000Z'));
  assert.deepEqual(res.merged.channelCategories, ['عمومی', 'فناوری']);
  assert.equal(res.merged.channelCategoryColors['فناوری'], '#e53935');
  assert.equal(res.merged.channelCategoryIcons['فناوری'], '🚀');
  assert.deepEqual(res.merged.channels[0].categories, ['فناوری']);
  assert.equal(res.needsRemoteWrite, true);
});

test('collectFactoryResetKeys selects all app storage keys and preserves unrelated keys', () => {
  const sampleKeys = [
    'youtubeManagerData',
    'youtubeManagerDarkMode',
    'youtubeManagerCardSize',
    'youtubeManagerActiveTab',
    'youtubeManagerLang',
    'ymView',
    'ymCollapsedBatches',
    'ymFilterPinned',
    'ymApiKey',
    'ymDlEndpoint',
    'ymYtCookie',
    'ymGhToken',
    'ymGhGistId',
    'ymGhAuto',
    'ymGhMeta_abc123',
    'ymGhClockOffsetMs',
    'ymUpdaterRepo',
    'ymUpdaterBranch',
    'ymCloudRevision',
    'ymCloudOwner',
    'ymPendingLocalDirty',
    'firebase:authUser:xyz',
    'otherAppPreference',
  ];
  const cleared = collectFactoryResetKeys(sampleKeys);
  assert.equal(cleared.includes('youtubeManagerData'), true);
  assert.equal(cleared.includes('ymGhToken'), true);
  assert.equal(cleared.includes('ymGhMeta_abc123'), true);
  assert.equal(cleared.includes('ymFilterPinned'), true);
  assert.equal(cleared.includes('ymApiKey'), true);
  assert.equal(cleared.includes('firebase:authUser:xyz'), false);
  assert.equal(cleared.includes('otherAppPreference'), false);
  assert.equal(shouldClearKeyOnFactoryReset(''), false);
  assert.equal(cleared.length, sampleKeys.length - 2);
});

test('otaUpdater parses repo specs, validates branches, and orders single-file HTML sources', () => {
  assert.equal(parseGhRepoSpec('mohammadmh44/ytmangheymo3935public'), 'mohammadmh44/ytmangheymo3935public');
  assert.equal(parseGhRepoSpec('https://github.com/owner/repo.git/'), 'owner/repo');
  assert.equal(parseGhRepoSpec('github.com/owner/repo/tree/main'), 'owner/repo');
  assert.equal(parseGhRepoSpec('invalid-repo'), null);
  assert.equal(parseGhRepoSpec('../evil'), null);

  assert.equal(validateGhBranch(''), 'main');
  assert.equal(validateGhBranch('offline-build'), 'offline-build');
  assert.equal(validateGhBranch('feat/mobile'), 'feat/mobile');
  assert.equal(validateGhBranch('bad..branch'), null);
  assert.equal(validateGhBranch('has space'), null);

  const sources = buildGhOtaSources('owner/repo', 'main');
  assert.equal(sources[0].branch, 'offline-build');
  assert.equal(sources[0].path, 'index.html');
  assert.equal(sources.some(s => s.path === 'dist/index.html'), true);
  assert.equal(sources.some(s => s.kind === 'release'), true);
});

test('otaUpdater validates bundled HTML, rejects raw Vite index.html, and prevents boot loops', () => {
  const rawVite = '<!DOCTYPE html><html><head></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>';
  assert.equal(isValidBundledAppHtml(rawVite, 100).ok, false);

  const bundled = `<!DOCTYPE html><html><head><meta name="ym-build-sha" content="abcdef123456" /></head><body><div id="root"></div><script type="module">${'x'.repeat(1200)}</script></body></html>`;
  const ok = isValidBundledAppHtml(bundled, 1000);
  assert.equal(ok.ok, true);
  assert.equal(extractOtaBuildShaFromHtml(bundled), 'abcdef123456');

  assert.equal(compareOtaUpdate('abcdef1', 'abcdef123456'), false);
  assert.equal(compareOtaUpdate('abcdef123456', '999999999999'), true);
  assert.equal(compareOtaUpdate('', 'abcdef123456'), true);

  const guarded = injectOtaBootGuard(bundled, '999999999999');
  assert.equal(guarded.includes('window.__YM_OTA_BOOTED__="999999999999"'), true);
  assert.equal(extractOtaBuildShaFromHtml(guarded), '999999999999');

  // Loop guard & safe mode checks
  assert.equal(shouldBootCachedOta({
    protocol: 'file:',
    search: '',
    hash: '',
    currentBootedSha: '',
    cachedSha: '999999999999',
    cachedInstalledOn: 'file:',
    currentOrigin: 'file:',
    fileBuildSha: 'abcdef123456',
    autoBootEnabled: false,
  }), true);

  assert.equal(shouldBootCachedOta({
    protocol: 'file:',
    search: '?safe=1',
    hash: '',
    currentBootedSha: '',
    cachedSha: '999999999999',
    cachedInstalledOn: 'file:',
    currentOrigin: 'file:',
    fileBuildSha: 'abcdef123456',
    autoBootEnabled: true,
  }), false);

  assert.equal(shouldBootCachedOta({
    protocol: 'file:',
    search: '',
    hash: '',
    currentBootedSha: '999999999999',
    cachedSha: '999999999999',
    cachedInstalledOn: 'file:',
    currentOrigin: 'file:',
    fileBuildSha: '',
    autoBootEnabled: true,
  }), false);

  assert.equal(shouldBootCachedOta({
    protocol: 'https:',
    search: '',
    hash: '',
    currentBootedSha: '',
    cachedSha: '999999999999',
    cachedInstalledOn: 'https://other.example',
    currentOrigin: 'https://mine.example',
    fileBuildSha: '',
    autoBootEnabled: true,
  }), false);

  // New OTA storage keys are cleaned on factory reset
  const otaKeys = collectFactoryResetKeys(['ymOtaMeta', 'ymUpdaterAutoCheck', 'ymUpdaterToken', 'keepMe']);
  assert.deepEqual(otaKeys, ['ymOtaMeta', 'ymUpdaterAutoCheck', 'ymUpdaterToken']);
});
