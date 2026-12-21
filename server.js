const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const PORT = Number(process.env.PORT) || 4190;
const HOST = '127.0.0.1';
const ROOT = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function execGit(args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: ROOT, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || stdout || err.message).trim()));
      resolve((stdout || '').trim());
    });
  });
}

function getDhakaTimeParts() {
  const now = new Date();
  const bdMs = now.getTime() + 6 * 60 * 60 * 1000;
  const bd = new Date(bdMs);
  const pad = (n) => String(n).padStart(2, '0');
  const iso = `${bd.getUTCFullYear()}-${pad(bd.getUTCMonth() + 1)}-${pad(bd.getUTCDate())}T${pad(bd.getUTCHours())}:${pad(bd.getUTCMinutes())}:${pad(bd.getUTCSeconds())}+06:00`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const label = `${months[bd.getUTCMonth()]} ${pad(bd.getUTCDate())}, ${pad(bd.getUTCHours())}:${pad(bd.getUTCMinutes())}`;
  return { iso, label };
}

function handleUpdateBalance(req, res) {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 65536) req.destroy();
  });
  req.on('end', async () => {
    try {
      const payload = JSON.parse(body || '{}');
      const v1 = Number(payload['30063197']);
      const v2 = Number(payload['32405143']);
      if (!Number.isFinite(v1) || v1 < 0 || !Number.isFinite(v2) || v2 < 0) {
        return sendJson(res, 400, { ok: false, message: 'Invalid meter values' });
      }

      const balancePath = path.join(ROOT, 'api', 'balance.json');
      const historyPath = path.join(ROOT, 'api', 'history.json');
      const { iso, label } = getDhakaTimeParts();

      let currentBalances = [];
      try {
        currentBalances = JSON.parse(fs.readFileSync(balancePath, 'utf8'));
      } catch (_) {}

      const byMeter = new Map((Array.isArray(currentBalances) ? currentBalances : []).map((x) => [String(x.meterNumber), x]));
      const values = { '30063197': Math.round(v1 * 100) / 100, '32405143': Math.round(v2 * 100) / 100 };
      const defaults = { '30063197': '6603105862', '32405143': '5687241046' };

      const updatedBalances = ['30063197', '32405143'].map((meter) => {
        const prev = byMeter.get(meter) || {};
        return {
          meterNumber: meter,
          accountId: prev.accountId || defaults[meter],
          accountType: prev.accountType || 'Pre Paid',
          balanceRemaining: values[meter],
          connectionStatus: prev.connectionStatus || 'Active',
          lastUpdated: iso,
          stale: false
        };
      });

      let history = {};
      try {
        history = JSON.parse(fs.readFileSync(historyPath, 'utf8')) || {};
      } catch (_) {}

      ['30063197', '32405143'].forEach((meter) => {
        const arr = Array.isArray(history[meter]) ? history[meter] : [];
        arr.push({ time: label, balance: values[meter] });
        history[meter] = arr.slice(-48);
      });

      fs.mkdirSync(path.join(ROOT, 'api'), { recursive: true });
      fs.writeFileSync(balancePath, JSON.stringify(updatedBalances, null, 4) + '\n', 'utf8');
      fs.writeFileSync(historyPath, JSON.stringify(history, null, 4) + '\n', 'utf8');

      let pushed = false;
      let syncMsg = 'Saved locally on desktop.';
      try {
        await execGit(['add', 'api/balance.json', 'api/history.json']);
        const diff = await execGit(['status', '--porcelain', 'api/balance.json', 'api/history.json']);
        if (diff) {
          await execGit(['commit', '-m', 'chore: update DPDC meter balances from desktop app']);
          await execGit(['pull', '--rebase', 'origin', 'main']);
          await execGit(['push', 'origin', 'main']);
          pushed = true;
          syncMsg = 'Saved & pushed to GitHub (phone app will update in ~1 min).';
        } else {
          pushed = true;
          syncMsg = 'Balances already up to date.';
        }
      } catch (gitErr) {
        syncMsg = `Saved locally, but GitHub push failed: ${gitErr.message}`;
      }

      return sendJson(res, 200, { ok: true, pushed, message: syncMsg, balances: updatedBalances, history });
    } catch (err) {
      return sendJson(res, 400, { ok: false, message: err.message });
    }
  });
}

const server = http.createServer((req, res) => {
  const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (req.method === 'GET' && reqPath === '/api/desktop-status') {
    return sendJson(res, 200, { desktopSync: true, port: PORT });
  }
  if (req.method === 'POST' && reqPath === '/api/update-balance') {
    return handleUpdateBalance(req, res);
  }

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(ROOT, safePath === path.sep || safePath === '.' ? 'index.html' : safePath);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stats) => {
    if (!err && stats.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    }
    fs.readFile(filePath, (readErr, data) => {
      if (readErr) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      res.end(data);
    });
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`Matrix Desktop server already running at http://localhost:${PORT}/`);
    process.exit(0);
  }
  console.error('Server error:', err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Matrix Desktop running at http://127.0.0.1:${PORT}/`);
});
