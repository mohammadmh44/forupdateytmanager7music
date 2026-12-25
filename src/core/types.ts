export type TabId =
  | 'import'
  | 'preview'
  | 'archive'
  | 'playlists'
  | 'channels'
  | 'categories'
  | 'queue'
  | 'settings';

export type ViewMode = 'large' | 'small' | 'list';
export type LangCode = 'fa' | 'en';
export type WatchStatusFilter = 'all' | 'watched' | 'unwatched';
export type VideoTypeFilter = 'all' | 'short' | 'video';
export type VideoSortMode =
  | 'newest'
  | 'oldest'
  | 'priority_desc'
  | 'priority_asc'
  | 'views_desc'
  | 'views_asc';

export interface VideoItem {
  id: string;
  title: string;
  channel?: string;
  channelUrl?: string;
  viewCount?: number;
  thumbnail: string;
  priority: number;
  category?: string;
  categories?: string[];
  addedAt?: string;
  extractedAt?: string;
  catsUpdatedAt?: string;
  updatedAt?: string;
  batch?: string;
  short?: boolean;
  fromPlaylist?: string;
  queuedAt?: string;
}

export interface WatchQueue {
  id: string;
  name: string;
  items: VideoItem[];
  createdAt?: string;
}

export interface PlaylistItem {
  id: string;
  url: string;
  title: string;
  addedAt: string;
  importedAt?: string;
  count: number | null;
  priority: number;
  thumb: string;
  channel?: string;
  titleEdited?: boolean;
  metaOk?: boolean;
  metaTry?: number;
}

export interface ChannelItem {
  id: string;
  name: string;
  url: string;
  channelId: string;
  handle: string;
  thumb: string;
  priority: number;
  addedAt: string;
  category?: string;
  categories?: string[];
  catsUpdatedAt?: string;
  updatedAt?: string;
}

export interface AppData {
  version: string;
  savedVideos: VideoItem[];
  categories: string[];
  categoryColors: Record<string, string>;
  categoryIcons: Record<string, string>;
  channelCategories: string[];
  channelCategoryColors: Record<string, string>;
  channelCategoryIcons: Record<string, string>;
  lastCategory: string;
  lastChannelCategory: string;
  activeQueue: string;
  watchProgress: Record<string, number>;
  previewQueue: VideoItem[];
  watchQueue: VideoItem[];
  queues: WatchQueue[];
  playlists: PlaylistItem[];
  channels: ChannelItem[];
  deletedLog: Record<string, number>;
}

export interface ParsedLink {
  u: string;
  id: string | null;
  pl: string | null;
  short: boolean;
}

export interface ParsedChannelInput {
  id: string;
  name: string;
  url: string;
  channelId: string;
  handle: string;
}

export interface SearchHit {
  kind: 'saved' | 'preview' | 'queue' | 'playlist' | 'channel';
  item: any;
  whereLabel: string;
  extra: string;
  score: number;
}

export interface SyncStateEntry {
  state: 'offline' | 'syncing' | 'connected';
  label: string;
}

export interface UnifiedParsedResult {
  videos: ParsedLink[];
  channels: ParsedChannelInput[];
  playlists: Array<{ id: string; vid: string | null }>;
  bad: string[];
  totalTokens: number;
  dupVideoInline: number;
}
