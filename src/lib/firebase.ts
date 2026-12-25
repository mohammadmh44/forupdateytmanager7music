import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  buildSyncPayload,
  mergeLibraryStates,
  mergeTombstones,
  normalizeAppData,
  pruneDeletedItems,
  reconstructAppDataFromCloud,
} from '../core/sync';
import type { AppData } from '../core/types';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export interface CloudSyncStatus {
  state: 'offline' | 'syncing' | 'connected';
  shortLabel: string;
  userText: string;
  metaText: string;
  signedIn: boolean;
  userEmail?: string;
}

function stableHash(obj: unknown): string {
  try {
    return JSON.stringify(obj);
  } catch {
    return String(Math.random());
  }
}

export class FirebaseCloudController {
  private app: FirebaseApp | null = null;
  private auth: Auth | null = null;
  private db: Firestore | null = null;
  private currentUser: User | null = null;
  private localSyncRevision = 0;
  private localSyncOwner = '';
  private existingMetaCreatedAt: any = null;
  private bucketCreatedAtMap = new Map<string, any>();
  private lastPushedBucketHashes = new Map<string, string>();
  private syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private settleSnapshotTimer: ReturnType<typeof setTimeout> | null = null;
  private pushInFlight = false;
  private queuedPush = false;
  private hasPendingLocalChanges = false;
  private isApplyingCloud = false;
  private unsubMeta: Unsubscribe | null = null;
  private unsubBuckets: Unsubscribe | null = null;
  private unsubAuth: Unsubscribe | null = null;
  private lastAppliedBucketDigest = '';
  private latestMetaDoc: Record<string, any> | null = null;
  private latestBucketDocs: Array<Record<string, any>> = [];
  private hasReceivedMetaSnap = false;
  private hasReceivedBucketsSnap = false;
  private selfWrittenRevs = new Set<number>();
  private lastPushCompletedAt = 0;
  private readonly isLocalFileOrigin =
    typeof location !== 'undefined' &&
    (location.protocol === 'content:' || location.protocol === 'file:');

  constructor(
    private readonly getAppData: () => AppData,
    private readonly applyCloudData: (data: AppData) => void,
    private readonly onStatus: (status: CloudSyncStatus) => void,
    private readonly onToast: (msg: string) => void
  ) {
    try {
      this.localSyncRevision = Number(localStorage.getItem('ymCloudRevision') || '0') || 0;
      this.localSyncOwner = localStorage.getItem('ymCloudOwner') || '';
      this.hasPendingLocalChanges = localStorage.getItem('ymPendingLocalDirty') === '1';
    } catch {}

    if (!this.isLocalFileOrigin) {
      try {
        this.app = initializeApp(firebaseConfig);
        this.auth = getAuth(this.app);
        this.db = getFirestore(this.app, firebaseConfig.firestoreDatabaseId);
      } catch (e) {
        console.warn('Cloud sync initialization skipped:', e);
      }
    }
  }

  public start(): void {
    if (!this.auth) {
      this.emitStatus(
        'offline',
        'آفلاین',
        this.isLocalFileOrigin
          ? 'وضعیت: فایل آفلاین محلی (برای همگام‌سازی ابری اپ را روی لینک وب باز کنید)'
          : 'وضعیت: همگام‌سازی ابری در دسترس نیست (ذخیره محلی فعال است).',
        ''
      );
      return;
    }

    this.unsubAuth = onAuthStateChanged(this.auth, async user => {
      this.detachListeners();
      this.currentUser = user || null;
      this.existingMetaCreatedAt = null;
      this.bucketCreatedAtMap.clear();
      this.lastPushedBucketHashes.clear();
      this.lastAppliedBucketDigest = '';

      if (!user) {
        this.emitStatus(
          'offline',
          'آفلاین',
          this.isLocalFileOrigin
            ? 'وضعیت: فایل آفلاین محلی (برای همگام‌سازی ابری اپ را از لینک وب باز کنید)'
            : 'وضعیت: وارد نشده (فقط ذخیره محلی در همین مرورگر)',
          this.isLocalFileOrigin
            ? 'برای استفاده از همگام‌سازی ابری، فایل را روی لینک وب باز کنید یا از دکمه Export/Import استفاده کنید.'
            : 'برای همگام‌سازی خودکار بین ویندوز و موبایل، وارد حساب گوگل شوید.'
        );
        return;
      }

      try {
        await this.performInitialCloudSync(user);
      } catch (e) {
        console.error('Initial cloud sync error:', e);
        this.emitStatus(
          'connected',
          'خطا',
          `متصل به: ${user.displayName || user.email || user.uid}`,
          'اتصال برقرار شد ولی بارگذاری کامل انجام نشد. «همگام‌سازی فوری» را بزنید.'
        );
      }
    });
  }

  public dispose(): void {
    if (this.syncDebounceTimer) clearTimeout(this.syncDebounceTimer);
    if (this.settleSnapshotTimer) clearTimeout(this.settleSnapshotTimer);
    this.detachListeners();
    if (this.unsubAuth) {
      this.unsubAuth();
      this.unsubAuth = null;
    }
  }

  private detachListeners(): void {
    if (this.unsubMeta) {
      this.unsubMeta();
      this.unsubMeta = null;
    }
    if (this.unsubBuckets) {
      this.unsubBuckets();
      this.unsubBuckets = null;
    }
  }

  private emitStatus(
    state: 'offline' | 'syncing' | 'connected',
    shortLabel: string,
    userText: string,
    metaText?: string
  ): void {
    const label =
      state === 'connected' && this.currentUser
        ? `حساب گوگل (${this.currentUser.email || this.currentUser.displayName || 'متصل'})`
        : shortLabel;
    this.onStatus({
      state,
      shortLabel: label,
      userText,
      metaText: metaText ?? '',
      signedIn: Boolean(this.currentUser),
      userEmail: this.currentUser?.email || undefined,
    });
  }

  private handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
    const u = this.auth?.currentUser;
    const errInfo: FirestoreErrorInfo = {
      error: error instanceof Error ? error.message : String(error),
      authInfo: {
        userId: u?.uid,
        email: u?.email,
        emailVerified: u?.emailVerified,
        isAnonymous: u?.isAnonymous,
        tenantId: u?.tenantId,
        providerInfo: (u?.providerData || []).map(p => ({
          providerId: p.providerId,
          displayName: p.displayName,
          email: p.email,
          photoUrl: p.photoURL,
        })),
      },
      operationType,
      path,
    };
    console.error('Firestore Error: ', JSON.stringify(errInfo));
    throw new Error(JSON.stringify(errInfo));
  }

  private async testConnection(): Promise<void> {
    if (!this.db || !this.currentUser) return;
    try {
      await getDocFromServer(doc(this.db, 'test', 'connection'));
    } catch (error) {
      if (error instanceof Error && error.message.includes('the client is offline')) {
        console.error('Please check your Firebase configuration.');
      }
    }
  }

  private async ensureUserProfile(user: User): Promise<void> {
    if (!this.db) return;
    const userPath = `users/${user.uid}`;
    const userRef = doc(this.db, 'users', user.uid);
    try {
      const snap = await getDoc(userRef);
      const nextDisplay = String(user.displayName || user.email || 'User').slice(0, 150);
      const nextPhoto = String(user.photoURL || '').slice(0, 1000);
      const nextEmail = String(user.email || '').slice(0, 320);

      if (!snap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          email: nextEmail,
          displayName: nextDisplay,
          photoURL: nextPhoto,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const cur = snap.data();
        if (cur.displayName !== nextDisplay || cur.photoURL !== nextPhoto) {
          await setDoc(userRef, {
            uid: cur.uid,
            email: cur.email,
            displayName: nextDisplay,
            photoURL: nextPhoto,
            createdAt: cur.createdAt,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (error) {
      this.handleFirestoreError(error, OperationType.WRITE, userPath);
    }
  }

  private primeBucketHashes(buckets: Array<Record<string, any>>): void {
    this.lastPushedBucketHashes.clear();
    for (const b of buckets) {
      if (!b || !b.kind) continue;
      const safeQ = b.queueId ? String(b.queueId).replace(/[^a-zA-Z0-9_-]/g, '_') : '';
      const bucketId = safeQ
        ? `${b.kind}_${safeQ}_${b.bucketIndex ?? 0}`
        : `${b.kind}_${b.bucketIndex ?? 0}`;
      const hashable = {
        ownerId: b.ownerId,
        kind: b.kind,
        bucketIndex: b.bucketIndex,
        queueId: b.queueId || '',
        items: b.items || [],
        progressMap: b.progressMap || {},
      };
      this.lastPushedBucketHashes.set(bucketId.slice(0, 128), stableHash(hashable));
    }
  }

  private computeBucketDigest(buckets: Array<Record<string, any>>): string {
    const clean = (buckets || [])
      .map(b => ({
        k: b.kind || '',
        i: b.bucketIndex || 0,
        q: b.queueId || '',
        items: b.items || [],
        pm: b.progressMap || {},
      }))
      .sort((a, b) =>
        `${a.k}_${a.q}_${a.i}`.localeCompare(`${b.k}_${b.q}_${b.i}`)
      );
    return stableHash(clean);
  }

  private applyCloudStateToApp(cloudData: AppData, rev: number, preserveLocalTombstones = true): void {
    this.isApplyingCloud = true;
    try {
      this.localSyncRevision = Math.max(this.localSyncRevision, Number(rev) || 0);
      localStorage.setItem('ymCloudRevision', String(this.localSyncRevision));
      if (this.currentUser) {
        this.localSyncOwner = this.currentUser.uid;
        localStorage.setItem('ymCloudOwner', this.currentUser.uid);
      }
      const next = preserveLocalTombstones
        ? mergeTombstones(cloudData, this.getAppData())
        : pruneDeletedItems(normalizeAppData(cloudData));
      this.applyCloudData(next);
    } finally {
      this.isApplyingCloud = false;
    }
  }

  private async pushLibraryToCloud(data: AppData, nextRevision: number): Promise<void> {
    if (!this.db || !this.currentUser) return;
    if (this.pushInFlight) {
      this.queuedPush = true;
      return;
    }
    if (this.settleSnapshotTimer) {
      clearTimeout(this.settleSnapshotTimer);
      this.settleSnapshotTimer = null;
    }
    this.pushInFlight = true;
    const u = this.currentUser;
    const userLabel = `متصل به: ${u.displayName || u.email || u.uid} (${u.email || ''})`;
    this.emitStatus('syncing', 'در حال همگام‌سازی...', userLabel);

    try {
      const uid = u.uid;
      // Normalize revision monotonically ahead of any seen remote revision
      const remoteRevSeen = Number(this.latestMetaDoc?.syncRevision) || 0;
      const targetRev = Math.max(nextRevision, this.localSyncRevision + 1, remoteRevSeen + 1);
      this.selfWrittenRevs.add(targetRev);
      const cleanData = pruneDeletedItems(normalizeAppData(data));
      const payload = buildSyncPayload(cleanData, uid, targetRev);

      // Step 1: Write ONLY changed buckets & delete removed buckets FIRST (atomic before meta bump)
      const activeBucketIds = new Set(payload.buckets.map(b => b.bucketId));
      const ops: Array<{
        type: 'set' | 'delete';
        bucketId: string;
        hash?: string;
        ref: any;
        data?: any;
      }> = [];

      for (const b of payload.buckets) {
        const nextHash = stableHash(b.doc);
        const prevHash = this.lastPushedBucketHashes.get(b.bucketId);
        if (prevHash === nextHash && this.bucketCreatedAtMap.has(b.bucketId)) {
          continue; // unchanged bucket -> skip write for near-instant deletes & edits
        }
        const bRef = doc(this.db, 'users', uid, 'syncBuckets', b.bucketId);
        const knownCreated = this.bucketCreatedAtMap.get(b.bucketId);
        ops.push({
          type: 'set',
          bucketId: b.bucketId,
          hash: nextHash,
          ref: bRef,
          data: {
            ...b.doc,
            createdAt: knownCreated || serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }

      for (const staleId of this.bucketCreatedAtMap.keys()) {
        if (!activeBucketIds.has(staleId)) {
          ops.push({
            type: 'delete',
            bucketId: staleId,
            ref: doc(this.db, 'users', uid, 'syncBuckets', staleId),
          });
        }
      }

      if (ops.length > 0) {
        try {
          for (let i = 0; i < ops.length; i += 400) {
            const batch = writeBatch(this.db);
            const slice = ops.slice(i, i + 400);
            for (const op of slice) {
              if (op.type === 'set') batch.set(op.ref, op.data);
              else batch.delete(op.ref);
            }
            await batch.commit();
          }
          for (const op of ops) {
            if (op.type === 'delete') {
              this.bucketCreatedAtMap.delete(op.bucketId);
              this.lastPushedBucketHashes.delete(op.bucketId);
            } else if (op.hash) {
              this.lastPushedBucketHashes.set(op.bucketId, op.hash);
            }
          }
          if (payload.buckets.some(b => !this.bucketCreatedAtMap.has(b.bucketId))) {
            const bSnap = await getDocs(
              query(collection(this.db, 'users', uid, 'syncBuckets'), where('ownerId', '==', uid))
            );
            bSnap.forEach(d => {
              const dt = d.data();
              if (dt?.createdAt) this.bucketCreatedAtMap.set(d.id, dt.createdAt);
            });
          }
        } catch (err) {
          this.handleFirestoreError(err, OperationType.WRITE, `users/${uid}/syncBuckets`);
        }
      }

      // Step 2: Advance meta/library LAST as commit marker so Device B always reads fresh buckets
      const metaPath = `users/${uid}/meta/library`;
      const metaRef = doc(this.db, 'users', uid, 'meta', 'library');
      const metaWrite = {
        ...payload.meta,
        createdAt: this.existingMetaCreatedAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(metaRef, metaWrite);
        if (!this.existingMetaCreatedAt) {
          const freshMeta = await getDoc(metaRef);
          if (freshMeta.exists() && freshMeta.data().createdAt) {
            this.existingMetaCreatedAt = freshMeta.data().createdAt;
          }
        }
      } catch (err) {
        this.handleFirestoreError(err, OperationType.WRITE, metaPath);
      }

      this.localSyncRevision = targetRev;
      this.localSyncOwner = uid;
      this.lastPushCompletedAt = Date.now();
      this.lastAppliedBucketDigest = this.computeBucketDigest(payload.buckets.map(b => b.doc));
      if (!this.queuedPush) {
        this.hasPendingLocalChanges = false;
        try {
          localStorage.removeItem('ymPendingLocalDirty');
        } catch {}
      }
      localStorage.setItem('ymCloudRevision', String(this.localSyncRevision));
      localStorage.setItem('ymCloudOwner', uid);

      const nowStr = new Date().toLocaleTimeString('fa-IR-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
      this.emitStatus(
        'connected',
        'همگام',
        userLabel,
        `آخرین همگام‌سازی: ${nowStr} (نسخه ${this.localSyncRevision})`
      );
    } catch (err) {
      console.error('Cloud push failed:', err);
      this.emitStatus(
        'connected',
        'خطا در همگام‌سازی',
        userLabel,
        'خطا در ارسال تغییرات به ابر. دوباره تلاش کنید.'
      );
    } finally {
      this.pushInFlight = false;
      if (this.queuedPush) {
        this.queuedPush = false;
        this.pushLibraryToCloud(this.getAppData(), this.localSyncRevision + 1);
      }
    }
  }

  private scheduleSnapshotSettle(): void {
    if (this.settleSnapshotTimer) clearTimeout(this.settleSnapshotTimer);
    this.settleSnapshotTimer = setTimeout(() => {
      this.settleSnapshotTimer = null;
      this.maybeApplySnapshotUpdate();
    }, 90);
  }

  private maybeApplySnapshotUpdate(): void {
    if (
      !this.currentUser ||
      !this.hasReceivedMetaSnap ||
      !this.hasReceivedBucketsSnap ||
      this.isApplyingCloud ||
      this.pushInFlight ||
      this.hasPendingLocalChanges ||
      !this.latestMetaDoc
    ) {
      return;
    }
    const remoteRev = Number(this.latestMetaDoc.syncRevision) || 0;
    const digest = this.computeBucketDigest(this.latestBucketDocs);
    const isSelfRev = this.selfWrittenRevs.has(remoteRev);
    const sameRevCollision =
      remoteRev === this.localSyncRevision &&
      !isSelfRev &&
      Date.now() - this.lastPushCompletedAt > 5000 &&
      Boolean(this.lastAppliedBucketDigest) &&
      digest !== this.lastAppliedBucketDigest;

    if (remoteRev > this.localSyncRevision || sameRevCollision) {
      const reconstructed = reconstructAppDataFromCloud(this.latestMetaDoc, this.latestBucketDocs);
      const localNow = this.getAppData();
      const baseData = sameRevCollision
        ? mergeLibraryStates(localNow, reconstructed)
        : reconstructed;
      const localDelLog = localNow.deletedLog || {};
      const cloudDelLog = reconstructed.deletedLog || {};
      const localHasNewerTombstones = Object.entries(localDelLog).some(
        ([k, ts]) => (Number(ts) || 0) > (Number(cloudDelLog[k]) || 0)
      );
      const pruned = mergeTombstones(baseData, localNow);
      this.primeBucketHashes(this.latestBucketDocs);
      this.lastAppliedBucketDigest = digest;
      this.applyCloudStateToApp(pruned, remoteRev, true);
      if (localHasNewerTombstones || sameRevCollision) {
        this.scheduleSync();
      }
      const nowStr = new Date().toLocaleTimeString('fa-IR-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
      this.emitStatus(
        'connected',
        'همگام',
        `متصل به: ${this.currentUser.displayName || this.currentUser.email || this.currentUser.uid}`,
        `به‌روزرسانی خودکار از دستگاه دیگر: ${nowStr} (نسخه ${remoteRev})`
      );
    }
  }

  private attachCloudListeners(uid: string): void {
    if (!this.db) return;
    this.detachListeners();
    this.hasReceivedMetaSnap = false;
    this.hasReceivedBucketsSnap = false;

    const metaRef = doc(this.db, 'users', uid, 'meta', 'library');
    this.unsubMeta = onSnapshot(
      metaRef,
      snap => {
        if (snap.metadata.hasPendingWrites) return;
        this.hasReceivedMetaSnap = true;
        if (snap.exists()) {
          this.latestMetaDoc = snap.data();
          if (this.latestMetaDoc.createdAt) this.existingMetaCreatedAt = this.latestMetaDoc.createdAt;
        } else {
          this.latestMetaDoc = null;
        }
        this.scheduleSnapshotSettle();
      },
      err => console.warn('Meta snapshot error:', err)
    );

    const bucketsQ = query(collection(this.db, 'users', uid, 'syncBuckets'), where('ownerId', '==', uid));
    this.unsubBuckets = onSnapshot(
      bucketsQ,
      snap => {
        if (snap.metadata.hasPendingWrites) return;
        this.hasReceivedBucketsSnap = true;
        this.latestBucketDocs = [];
        this.bucketCreatedAtMap.clear();
        snap.forEach(d => {
          const data = d.data();
          if (data?.createdAt) this.bucketCreatedAtMap.set(d.id, data.createdAt);
          this.latestBucketDocs.push(data);
        });
        this.scheduleSnapshotSettle();
      },
      err => console.warn('Buckets snapshot error:', err)
    );
  }

  private async performInitialCloudSync(user: User): Promise<void> {
    if (!this.db) return;
    const uid = user.uid;
    const userLabel = `متصل به: ${user.displayName || user.email || uid} (${user.email || ''})`;
    this.emitStatus('syncing', 'در حال بررسی...', userLabel);

    await this.ensureUserProfile(user);
    await this.testConnection();

    const metaPath = `users/${uid}/meta/library`;
    let metaSnap: any = null;
    let bucketsSnap: any = null;
    try {
      metaSnap = await getDoc(doc(this.db, 'users', uid, 'meta', 'library'));
      bucketsSnap = await getDocs(
        query(collection(this.db, 'users', uid, 'syncBuckets'), where('ownerId', '==', uid))
      );
    } catch (err) {
      this.handleFirestoreError(err, OperationType.GET, metaPath);
    }

    this.bucketCreatedAtMap.clear();
    const bucketDocs: Array<Record<string, any>> = [];
    bucketsSnap.forEach((d: any) => {
      const dt = d.data();
      if (dt?.createdAt) this.bucketCreatedAtMap.set(d.id, dt.createdAt);
      bucketDocs.push(dt);
    });

    const localData = this.getAppData();
    const sameOwnerPreviously = this.localSyncOwner === uid && this.localSyncRevision > 0;

    if (metaSnap && metaSnap.exists()) {
      const metaData = metaSnap.data();
      if (metaData.createdAt) this.existingMetaCreatedAt = metaData.createdAt;
      const remoteRev = Number(metaData.syncRevision) || 1;
      const cloudData = reconstructAppDataFromCloud(metaData, bucketDocs);
      this.primeBucketHashes(bucketDocs);
      this.lastAppliedBucketDigest = this.computeBucketDigest(bucketDocs);

      const localHasNewerTombstones = Object.entries(localData.deletedLog || {}).some(
        ([k, ts]) => (Number(ts) || 0) > (Number(cloudData.deletedLog?.[k]) || 0)
      );

      if (
        sameOwnerPreviously &&
        remoteRev >= this.localSyncRevision &&
        !this.hasPendingLocalChanges &&
        !localHasNewerTombstones
      ) {
        this.applyCloudStateToApp(cloudData, remoteRev, true);
        this.emitStatus(
          'connected',
          'همگام',
          userLabel,
          `متصل — آخرین نسخه ابری (${remoteRev}) دریافت شد`
        );
      } else {
        const merged = mergeLibraryStates(localData, cloudData);
        const nextRev = Math.max(remoteRev, this.localSyncRevision) + 1;
        this.applyCloudStateToApp(merged, nextRev, true);
        await this.pushLibraryToCloud(merged, nextRev);
      }
    } else {
      this.existingMetaCreatedAt = null;
      const nextRev = Math.max(1, this.localSyncRevision + 1);
      await this.pushLibraryToCloud(localData, nextRev);
    }

    this.attachCloudListeners(uid);
  }

  public scheduleSync(): void {
    if (!this.currentUser || !this.db || this.isApplyingCloud) return;
    this.hasPendingLocalChanges = true;
    if (this.settleSnapshotTimer) {
      clearTimeout(this.settleSnapshotTimer);
      this.settleSnapshotTimer = null;
    }
    try {
      localStorage.setItem('ymPendingLocalDirty', '1');
    } catch {}
    if (this.syncDebounceTimer) clearTimeout(this.syncDebounceTimer);
    this.emitStatus(
      'syncing',
      'در صف ذخیره...',
      `متصل به: ${this.currentUser.displayName || this.currentUser.email || this.currentUser.uid}`
    );
    this.syncDebounceTimer = setTimeout(() => {
      this.pushLibraryToCloud(this.getAppData(), this.localSyncRevision + 1);
    }, 450);
  }

  public async pullLatestFromCloud(): Promise<void> {
    if (!this.db || !this.currentUser || this.pushInFlight || this.hasPendingLocalChanges) return;
    try {
      const uid = this.currentUser.uid;
      const metaSnap = await getDocFromServer(doc(this.db, 'users', uid, 'meta', 'library')).catch(() => null);
      if (!metaSnap || !metaSnap.exists()) return;
      const metaData = metaSnap.data();
      const remoteRev = Number(metaData.syncRevision) || 0;
      if (remoteRev > this.localSyncRevision) {
        const bucketsSnap = await getDocs(
          query(collection(this.db, 'users', uid, 'syncBuckets'), where('ownerId', '==', uid))
        );
        const bucketDocs: Array<Record<string, any>> = [];
        this.bucketCreatedAtMap.clear();
        bucketsSnap.forEach(d => {
          const dt = d.data();
          if (dt?.createdAt) this.bucketCreatedAtMap.set(d.id, dt.createdAt);
          bucketDocs.push(dt);
        });
        const cloudData = reconstructAppDataFromCloud(metaData, bucketDocs);
        this.primeBucketHashes(bucketDocs);
        this.lastAppliedBucketDigest = this.computeBucketDigest(bucketDocs);
        this.applyCloudStateToApp(cloudData, remoteRev, true);
      }
    } catch {}
  }

  public async signIn(): Promise<void> {
    if (this.isLocalFileOrigin) {
      const msg =
        'در آدرس فایل محلی (content:// یا file://) مرورگر اجازه ورود گوگل نمی‌دهد. نسخه وب اپ را باز کنید یا از Export/Import استفاده کنید.';
      this.emitStatus('offline', 'آفلاین', msg, msg);
      this.onToast(msg);
      return;
    }
    if (!this.auth) {
      this.onToast('سرویس ابری در دسترس نیست (آفلاین)');
      return;
    }
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(this.auth, provider);
      this.onToast('✅ با موفقیت وارد حساب گوگل شدید');
    } catch (e) {
      console.error('Google Sign-In failed:', e);
      this.onToast('❌ ورود لغو شد یا مرورگر پنجره ورود را مسدود کرد');
    }
  }

  public async signOut(): Promise<void> {
    if (!this.auth) return;
    if (this.syncDebounceTimer) clearTimeout(this.syncDebounceTimer);
    if (this.settleSnapshotTimer) clearTimeout(this.settleSnapshotTimer);
    try {
      await signOut(this.auth);
      this.onToast('از حساب خارج شدید (داده‌های محلی حفظ شد)');
    } catch (e) {
      console.error('Sign-out error:', e);
    }
  }

  public async syncNow(showToast = true): Promise<void> {
    if (!this.currentUser || !this.db) {
      if (showToast) this.onToast('ابتدا وارد حساب گوگل شوید');
      return;
    }
    if (this.syncDebounceTimer) clearTimeout(this.syncDebounceTimer);
    this.hasPendingLocalChanges = true;
    await this.pushLibraryToCloud(this.getAppData(), this.localSyncRevision + 1);
    if (showToast) this.onToast('☁️ همگام‌سازی با موفقیت انجام شد');
  }

  public isSignedIn(): boolean {
    return Boolean(this.currentUser);
  }
}
