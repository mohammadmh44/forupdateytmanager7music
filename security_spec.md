# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Strict Ownership & PII Isolation**: `/users/{userId}` stores PII (`email`, `displayName`, `photoURL`) and can only be read, created, or updated by the verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`). Listing `/users` is globally denied (`allow list: if false`).
2. **Master Gate on Subcollections**: No document under `/users/{userId}/meta/{docId}` or `/users/{userId}/syncBuckets/{bucketId}` may be accessed or written unless the parent `/users/{userId}` document exists with `uid == request.auth.uid` (verified via `get()` on single-doc operations).
3. **Immutable Ownership & Temporal Integrity**: `uid` / `ownerId` and `createdAt` cannot be modified after creation (`createdAt == request.time` on create; `updatedAt == request.time` on create/update).
4. **Bounded Shards & Arrays**: `categories` <= 200 items, `queuesMeta` <= 100 items, `SyncBucket.items` <= 200 maps, `SyncBucket.progressMap` <= 1500 entries. Unbounded payloads or shadow ghost fields are rejected via strict `hasAll` / `hasOnly` and `affectedKeys().hasOnly(...)`.
5. **Path Hardening**: All document IDs (`userId`, `bucketId`) must satisfy `^[a-zA-Z0-9_\-]+$` and `.size() <= 128`, and `meta/{docId}` only permits `docId == 'library'`.
6. **Secure List Queries**: `allow list` on `meta` and `syncBuckets` evaluates `resource.data.ownerId == request.auth.uid` directly without `get()` or `exists()`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Cross-Tenant Read/List**: User B attempts to `get` or `list` `/users/userA/meta/library` or `/users/userA/syncBuckets`. -> `PERMISSION_DENIED`.
2. **PII Directory Scraping**: User B attempts `list` on `/users`. -> `PERMISSION_DENIED`.
3. **Unverified Email Spoofing**: Authenticated user with `email_verified: false` tries to create/update `/users/{uid}` or subcollections. -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Create**: User A tries to create `/users/userA/meta/library` with `ownerId: "userB"`. -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: User A creates or updates `LibraryMeta` with extra ghost field `isAdmin: true`. -> `PERMISSION_DENIED`.
6. **Role / Immutable Field Tamper on Update**: User A updates `/users/userA` attempting to change `uid`, `email`, or `createdAt`. -> `PERMISSION_DENIED`.
7. **Forged Client Timestamp**: User A creates `SyncBucket` with backdated `createdAt` or `updatedAt != request.time`. -> `PERMISSION_DENIED`.
8. **Invalid Kind Enum**: User A writes `SyncBucket` with `kind: "arbitrary_exec"`. -> `PERMISSION_DENIED`.
9. **Array Overflow (Denial of Wallet)**: User A writes `SyncBucket` with `items.size() > 200` or `categories.size() > 200`. -> `PERMISSION_DENIED`.
10. **Element Type Poisoning**: User A writes `LibraryMeta` with `categories: [12345]`. -> `PERMISSION_DENIED`.
11. **Path ID Poisoning**: User A writes `/users/userA/syncBuckets/../../bad!id` or `>128` char ID or `/users/userA/meta/other`. -> `PERMISSION_DENIED`.
12. **Orphaned Subcollection Write**: User A tries to create `/users/userA/syncBuckets/saved_0` before `/users/userA` parent profile exists. -> `PERMISSION_DENIED`.
