#!/usr/bin/env node
/**
 * Builds vendor/firebase-sync.bundle.js from @firebase/app, @firebase/auth, and @firebase/firestore
 * using esbuild so Cashmemo_AI_Web runs 100% offline with zero CDN dependencies.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(REPO_ROOT, 'vendor', 'firebase-sync.bundle.js');

function resolveEsbuild(searchPaths) {
  const resolved = require.resolve('esbuild', { paths: searchPaths });
  return require(resolved);
}

async function main() {
  const searchPaths = [
    process.env.FIREBASE_BUNDLE_NODE_MODULES,
    path.join(REPO_ROOT, 'node_modules'),
    path.join(REPO_ROOT, 'tools', 'node_modules')
  ].filter(p => p && fs.existsSync(p));

  if (searchPaths.length === 0) {
    throw new Error(
      'Could not find node_modules with esbuild, @firebase/app, @firebase/auth, and @firebase/firestore. ' +
      'Install them in ./tools/node_modules or set FIREBASE_BUNDLE_NODE_MODULES=/path/to/node_modules.'
    );
  }

  const esbuild = resolveEsbuild(searchPaths);
  const entrySource = `
    import { initializeApp, getApps, deleteApp } from '@firebase/app';
    import {
      initializeAuth,
      getAuth,
      signInWithEmailAndPassword,
      signOut,
      onAuthStateChanged,
      browserLocalPersistence,
      browserSessionPersistence,
      inMemoryPersistence
    } from '@firebase/auth';
    import {
      initializeFirestore,
      getFirestore,
      memoryLocalCache,
      terminate,
      collection,
      doc,
      getDocFromServer,
      getDocsFromServer,
      setDoc,
      writeBatch,
      runTransaction,
      query,
      where,
      orderBy,
      onSnapshot,
      serverTimestamp,
      Timestamp
    } from '@firebase/firestore';

    const api = {
      initializeApp,
      getApps,
      deleteApp,
      initializeAuth,
      getAuth,
      signInWithEmailAndPassword,
      signOut,
      onAuthStateChanged,
      browserLocalPersistence,
      browserSessionPersistence,
      inMemoryPersistence,
      initializeFirestore,
      getFirestore,
      memoryLocalCache,
      terminate,
      collection,
      doc,
      getDocFromServer,
      getDocsFromServer,
      setDoc,
      writeBatch,
      runTransaction,
      query,
      where,
      orderBy,
      onSnapshot,
      serverTimestamp,
      Timestamp
    };

    if (typeof globalThis !== 'undefined') {
      globalThis.CashmemoFirebaseSdk = api;
    }
    if (typeof window !== 'undefined') {
      window.CashmemoFirebaseSdk = api;
    }
    export default api;
  `;

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  await esbuild.build({
    stdin: {
      contents: entrySource,
      resolveDir: REPO_ROOT,
      loader: 'js'
    },
    bundle: true,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    nodePaths: searchPaths,
    mainFields: ['browser', 'module', 'main'],
    conditions: ['browser', 'import', 'default'],
    outfile: OUT_FILE,
    define: {
      'process.env.NODE_ENV': '"production"'
    }
  });

  const stat = fs.statSync(OUT_FILE);
  console.log(`Built ${OUT_FILE} (${(stat.size / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
