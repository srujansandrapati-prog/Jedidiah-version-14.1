import fs from 'node:fs';
import path from 'node:path';

const vendorDir = path.join(process.cwd(), 'www', 'vendor');
fs.mkdirSync(vendorDir, { recursive: true });

const ASSETS = [
  {
    name: 'chart.umd.min.js',
    url: 'https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js'
  },
  {
    name: 'jszip.min.js',
    url: 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'
  },
  {
    name: 'pdf.min.js',
    url: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'
  },
  {
    name: 'pdf.worker.min.js',
    url: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'
  },
  {
    name: 'tex-svg.js',
    url: 'https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js'
  }
];

async function downloadFile(item) {
  const dest = path.join(vendorDir, item.name);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1024) {
    console.log(`[vendor] Cached: ${item.name}`);
    return { name: item.name, ok: true, cached: true };
  }

  try {
    const res = await fetch(item.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
    console.log(`[vendor] Downloaded: ${item.name} (${(buf.length / 1024).toFixed(1)} KB)`);
    return { name: item.name, ok: true, bytes: buf.length };
  } catch (err) {
    console.warn(`[vendor] Warning: Failed ${item.name} — ${err.message}`);
    return { name: item.name, ok: false, error: err.message };
  }
}

async function main() {
  const results = [];
  for (const asset of ASSETS) {
    results.push(await downloadFile(asset));
  }
  fs.writeFileSync(
    path.join(vendorDir, 'vendor-manifest.json'),
    JSON.stringify({ updatedAt: new Date().toISOString(), results }, null, 2) + '\n'
  );
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    console.warn(`[vendor] ${failed.length} file(s) fell back to CDN.`);
  } else {
    console.log('[vendor] All offline libraries bundled successfully.');
  }
}

main();
