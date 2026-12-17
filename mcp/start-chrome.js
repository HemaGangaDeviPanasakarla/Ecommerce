// start-chrome.js
// Cross-platform launcher that starts Chrome (or Edge) with the Chrome DevTools
// Protocol enabled so mcp/cdp-mcp-server.js can attach to it.
//
// Usage: node mcp/start-chrome.js [--port 9222] [--url <store-url>] [--dry-run]

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

function readArg(name, fallback) {
  const argv = process.argv.slice(2);
  const index = argv.indexOf(name);
  if (index !== -1 && argv[index + 1] && !argv[index + 1].startsWith('--')) {
    return argv[index + 1];
  }
  return fallback;
}

const dryRun = process.argv.includes('--dry-run');
const port = readArg('--port', process.env.CDP_PORT || '9222');
const storeUrl = readArg('--url', process.env.STORE_URL || 'http://localhost:5173/Ecommerce/');

function browserCandidates() {
  const candidates = [];
  if (process.platform === 'win32') {
    const bases = [
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      process.env.LOCALAPPDATA
    ];
    for (const base of bases) {
      if (!base) continue;
      candidates.push(path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
      candidates.push(path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    candidates.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge'
    );
  }
  return candidates;
}

function findBrowser() {
  for (const candidate of browserCandidates()) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

function probeVersion(deadline) {
  return new Promise((resolve) => {
    const attempt = () => {
      const req = http.get(`http://127.0.0.1:${port}/json/version`, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve(null);
          }
        });
      });
      req.on('error', () => {
        if (Date.now() > deadline) resolve(null);
        else setTimeout(attempt, 500);
      });
      req.setTimeout(2000, () => { req.destroy(); });
    };
    attempt();
  });
}

async function main() {
  const browser = findBrowser();
  if (!browser) {
    console.error('ERROR: Could not find Chrome or Edge.');
    console.error('Install Google Chrome, or launch it manually with:');
    console.error(
      `  chrome --remote-debugging-port=${port} --user-data-dir=<temp-dir> --enable-features=WebMCP "${storeUrl}"`
    );
    process.exit(1);
  }

  const profileDir = path.join(os.tmpdir(), 'webmcp-cdp-profile');
  mkdirSync(profileDir, { recursive: true });

  const launchArgs = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--enable-features=WebMCP',
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window',
    storeUrl
  ];

  console.log('Browser:  ', browser);
  console.log('Profile:  ', profileDir);
  console.log('CDP port: ', port);
  console.log('Store:    ', storeUrl);

  if (dryRun) {
    console.log('(dry run) Not launching. Would run:');
    console.log(`  "${browser}" ${launchArgs.join(' ')}`);
    return;
  }

  const child = spawn(browser, launchArgs, { detached: true, stdio: 'ignore' });
  child.unref();

  const version = await probeVersion(Date.now() + 10000);
  if (version && version.Browser) {
    console.log('CDP is reachable. Browser:', version.Browser);
  } else {
    console.warn(`WARNING: Could not reach CDP at http://127.0.0.1:${port}/json/version yet.`);
    console.warn('  - Chrome may still be starting. Wait a moment and re-check.');
    console.warn('  - If another instance uses this profile, close it and retry.');
    console.warn('  - Try a different port: node mcp/start-chrome.js --port 9333');
  }

  console.log('');
  console.log('Next steps:');
  console.log('  1. Keep the Chrome window open.');
  console.log('  2. Start the store if needed: npm run dev');
  console.log('  3. Start the MCP server:      npm run mcp:cdp');
  console.log(`  CDP endpoint: http://127.0.0.1:${port}/json/version`);
}

main().catch((err) => {
  console.error('ERROR:', err && err.message ? err.message : err);
  process.exit(1);
});
