import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const CONTENT_JS_GZIP_BUDGET_BYTES = 90_000;
const FORBIDDEN_PROD_PATTERNS = [
  { label: 'codeatlasDebug', regex: /\bcodeatlasDebug\b/ },
  { label: 'Dev state', regex: /\bDev\s+state\b/i },
];

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(rootDir, 'dist');
const allowDevMarkers = process.argv.includes('--allow-dev');

async function walkFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function formatKb(bytes) {
  return `${(bytes / 1000).toFixed(2)} kB`;
}

async function main() {
  let distStat;
  try {
    distStat = await stat(distDir);
  } catch {
    console.error(`dist directory not found at ${distDir}. Run npm run build first.`);
    process.exitCode = 1;
    return;
  }
  if (!distStat.isDirectory()) {
    console.error(`${distDir} is not a directory.`);
    process.exitCode = 1;
    return;
  }

  const files = (await walkFiles(distDir)).sort();
  let contentGzBytes = null;
  let totalRaw = 0;
  let totalGz = 0;
  const cleanlinessFailures = [];

  console.log('\nCodeAtlas dist size report:');
  console.log('File'.padEnd(50) + 'Raw'.padStart(12) + 'Gzipped'.padStart(12) + 'Gzip (kB)'.padStart(13));
  console.log('-'.repeat(87));

  for (const fullPath of files) {
    const relPath = relative(distDir, fullPath).replace(/\\/g, '/');
    const buf = await readFile(fullPath);
    const gz = gzipSync(buf).length;
    totalRaw += buf.length;
    totalGz += gz;

    if (relPath === 'content.js') {
      contentGzBytes = gz;
    }

    if (!allowDevMarkers && (relPath.endsWith('.js') || relPath.endsWith('.html'))) {
      const text = buf.toString('utf8');
      for (const pat of FORBIDDEN_PROD_PATTERNS) {
        if (pat.regex.test(text)) {
          cleanlinessFailures.push(`${relPath} contains forbidden dev marker "${pat.label}"`);
        }
      }
    }

    if (!relPath.startsWith('chunks/')) {
      console.log(
        relPath.padEnd(50) +
          `${buf.length} B`.padStart(12) +
          `${gz} B`.padStart(12) +
          formatKb(gz).padStart(13)
      );
    }
  }

  const chunkCount = files.filter((f) =>
    relative(distDir, f).replace(/\\/g, '/').startsWith('chunks/')
  ).length;
  console.log('-'.repeat(87));
  console.log(
    `Total (${files.length} files, incl. ${chunkCount} lazy chunks)`.padEnd(50) +
      `${totalRaw} B`.padStart(12) +
      `${totalGz} B`.padStart(12) +
      formatKb(totalGz).padStart(13)
  );

  if (contentGzBytes === null) {
    console.error('\nFAIL: dist/content.js is missing.');
    process.exitCode = 1;
    return;
  }

  const pctUsed = ((contentGzBytes / CONTENT_JS_GZIP_BUDGET_BYTES) * 100).toFixed(1);
  console.log(
    `\ncontent.js gzip budget: ${contentGzBytes} B / ${CONTENT_JS_GZIP_BUDGET_BYTES} B (${pctUsed}%)`
  );

  if (contentGzBytes > CONTENT_JS_GZIP_BUDGET_BYTES) {
    console.error(
      `FAIL: dist/content.js (${contentGzBytes} B gz) exceeds budget (${CONTENT_JS_GZIP_BUDGET_BYTES} B gz).`
    );
    process.exitCode = 1;
    return;
  }

  if (cleanlinessFailures.length > 0) {
    for (const msg of cleanlinessFailures) {
      console.error(`FAIL: ${msg}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log('PASS: Size budget and production cleanliness checks succeeded.\n');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

