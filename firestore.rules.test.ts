/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rules = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

test('firestore.rules uses rules_version 2 and default-deny catch-all', () => {
  assert.match(rules, /rules_version\s*=\s*'2'/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('firestore.rules enforces email_verified, immutable timestamps, and strict keys', () => {
  assert.match(rules, /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.match(rules, /incoming\(\)\.createdAt\s*==\s*request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt\s*==\s*request\.time/);
  assert.match(rules, /incoming\(\)\.createdAt\s*==\s*existing\(\)\.createdAt/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(/);
});

test('firestore.rules blocks PII listing and enforces list query ownership without get()', () => {
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*allow list:\s*if false;/);
  assert.match(rules, /match \/meta\/\{docId\}[\s\S]*allow list:\s*if isSignedIn\(\) && resource\.data\.ownerId == request\.auth\.uid;/);
  assert.match(rules, /match \/syncBuckets\/\{bucketId\}[\s\S]*allow list:\s*if isSignedIn\(\) && resource\.data\.ownerId == request\.auth\.uid;/);
});

test('firestore.rules covers every collection declared in firebase-blueprint.json', () => {
  assert.ok(blueprint.firestore['/users/{userId}']);
  assert.ok(blueprint.firestore['/users/{userId}/meta/{docId}']);
  assert.ok(blueprint.firestore['/users/{userId}/syncBuckets/{bucketId}']);
  assert.ok(blueprint.firestore['/test/connection']);

  assert.match(rules, /match \/users\/\{userId\}/);
  assert.match(rules, /match \/meta\/\{docId\}/);
  assert.match(rules, /match \/syncBuckets\/\{bucketId\}/);
  assert.match(rules, /match \/test\/connection/);
  assert.match(rules, /'channels'/);
  assert.match(rules, /'deleted'/);
  assert.match(rules, /channelCategories/);
});
