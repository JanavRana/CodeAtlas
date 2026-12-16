import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(rootDir, 'dist');
const isDevMode = process.argv.includes('--dev');
const mode = isDevMode ? 'development' : 'production';

const sharedDefine = {
  'process.env.NODE_ENV': JSON.stringify(mode),
  'import.meta.env.DEV': JSON.stringify(isDevMode),
  'import.meta.env.PROD': JSON.stringify(!isDevMode),
};

async function runBuild() {
  await rm(distDir, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });

  // 1. Content script: single self-contained IIFE bundle (CSS injected into Shadow DOM via ?inline).
  await build({
    root: rootDir,
    mode,
    configFile: false,
    plugins: [react()],
    define: sharedDefine,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: isDevMode,
      minify: !isDevMode,
      lib: {
        entry: resolve(rootDir, 'src/content/main.tsx'),
        name: 'CodeAtlasContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 2. Background service worker: ES module bundle.
  await build({
    root: rootDir,
    mode,
    configFile: false,
    define: sharedDefine,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: isDevMode,
      minify: !isDevMode,
      lib: {
        entry: resolve(rootDir, 'src/background/sw.ts'),
        formats: ['es'],
        fileName: () => 'sw.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 3. Lazy Mermaid extension iframe page, Options UI, and code-split chunks.
  await build({
    root: rootDir,
    mode,
    configFile: false,
    plugins: [react()],
    define: sharedDefine,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: isDevMode,
      minify: !isDevMode,
      rollupOptions: {
        input: {
          'diagram-frame': resolve(rootDir, 'diagram-frame.html'),
          options: resolve(rootDir, 'options.html'),
        },
        output: {
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  });

  await copyFile(resolve(rootDir, 'public/manifest.json'), resolve(distDir, 'manifest.json'));
}

runBuild().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
