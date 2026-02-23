const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { spawn } = require('child_process');

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const OUTBOX_DIR = path.join(__dirname, 'outbox');

function sendJson(res, status, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

function serveStatic(req, res) {
  let pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.svg': 'image/svg+xml',
      '.pdf': 'application/pdf'
    };
    const type = types[ext] || 'application/octet-stream';
    fs.readFile(filePath, (e, data) => {
      if (e) {
        res.writeHead(500);
        res.end('Server Error');
        return;
      }
      res.writeHead(200, { 'Content-Type': type });
      res.end(data);
    });
  });
}

function collectBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function writeTempPdf(base64, filenameHint) {
  ensureDir(OUTBOX_DIR);
  const safeName = filenameHint.replace(/[^a-zA-Z0-9_\-]/g, '_');
  const filePath = path.join(OUTBOX_DIR, `${safeName}.pdf`);
  const data = Buffer.from(base64, 'base64');
  fs.writeFileSync(filePath, data);
  return filePath;
}

function validateEmailEnv() {
  const host = process.env.SMTP_HOST;
  const port = process.env.SMTP_PORT;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.FROM_EMAIL || user;
  if (!host || !port || !user || !pass || !from) return null;
  return { host, port, user, pass, from };
}

function buildPowerShellScript({ to, from, subject, body, attachmentPath, smtp }) {
  const script = [
    `$ErrorActionPreference = 'Stop'`,
    `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12`,
    `$securePass = ConvertTo-SecureString -String '${smtp.pass.replace(/'/g, "''")}' -AsPlainText -Force`,
    `$cred = New-Object System.Management.Automation.PSCredential('${smtp.user.replace(/'/g, "''")}', $securePass)`,
    `Send-MailMessage -To '${to}' -From '${from}' -Subject '${subject.replace(/'/g, "''")}' -Body @'`,
    body,
    `@ -Attachments '${attachmentPath.replace(/'/g, "''")}' -SmtpServer '${smtp.host.replace(/'/g, "''")}' -Port ${smtp.port} -UseSsl -Credential $cred`
  ].join('\n');
  return script;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET') {
    if (req.url === '/health') {
      sendJson(res, 200, { ok: true });
      return;
    }
    serveStatic(req, res);
    return;
  }

  if (req.method === 'POST' && req.url === '/send') {
    try {
      const bodyBuf = await collectBody(req);
      const payload = JSON.parse(bodyBuf.toString('utf-8'));
      const { pdfBase64, driverName, idCardNumber, date, vehicleNumber, driverPhone } = payload || {};
      if (!pdfBase64 || !driverName || !idCardNumber || !date || !vehicleNumber) {
        sendJson(res, 400, { error: 'Missing required fields' });
        return;
      }
      const smtp = validateEmailEnv();
      if (!smtp) {
        sendJson(res, 500, { error: 'Email not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, FROM_EMAIL.' });
        return;
      }
      const filenameHint = `Day_Pass_${date}_${driverName}`;
      const pdfPath = writeTempPdf(pdfBase64, filenameHint);
      const to = 'passofficebia@gmail.com';
      const subject = 'Day pass Approvel';
      const body = [
        `Chithila Transport Day Pass`,
        ``,
        `Driver: ${driverName}`,
        `ID Card: ${idCardNumber}`,
        `Vehicle: ${vehicleNumber}`,
        `Phone: ${driverPhone || 'N/A'}`,
        `Date: ${date}`,
        ``,
        `Attached: PDF on letterhead`
      ].join('\n');
      const psScript = buildPowerShellScript({ to, from: smtp.from, subject, body, attachmentPath: path.resolve(pdfPath), smtp });
      const scriptPath = path.join(OUTBOX_DIR, `send_${Date.now()}.ps1`);
      fs.writeFileSync(scriptPath, psScript);
      const ps = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], { cwd: OUTBOX_DIR });
      let stderr = '';
      let stdout = '';
      ps.stdout.on('data', (d) => { stdout += d.toString(); });
      ps.stderr.on('data', (d) => { stderr += d.toString(); });
      ps.on('close', (code) => {
        if (code === 0) {
          sendJson(res, 200, { ok: true });
        } else {
          sendJson(res, 500, { error: 'Email send failed', details: stderr || stdout });
        }
      });
    } catch (e) {
      sendJson(res, 500, { error: 'Server error' });
    }
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}/`);
});
