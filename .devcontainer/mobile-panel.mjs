import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';

const PORT = 3000;
const OUT_DIR = path.resolve('out');
const PUB_DIR = path.resolve('studio/public');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(PUB_DIR, { recursive: true });

let activeJob = null;
let logs = ['Пульт запущен. Готов к работе.'];

function pushLog(text) {
  const lines = String(text).split(/\r?\n/).filter(Boolean);
  logs = [...logs, ...lines].slice(-60);
}

function getOpenCodeUrl() {
  const name = process.env.CODESPACE_NAME;
  const domain = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev';
  return name ? `https://${name}-4096.${domain}` : 'http://localhost:4096';
}

function getDiskFree() {
  try {
    return execSync("df -h . | awk 'NR==2{print $4 \" свободно из \" $2}'").toString().trim();
  } catch {
    return '—';
  }
}

function runCmd(label, cmd) {
  if (activeJob) return false;
  logs = [`▶ Запуск: ${label}...`];
  const proc = spawn('bash', ['-lc', cmd], { stdio: ['ignore', 'pipe', 'pipe'] });
  activeJob = { label, proc };
  proc.stdout.on('data', (d) => pushLog(d));
  proc.stderr.on('data', (d) => pushLog(d));
  proc.on('close', (code) => {
    pushLog(code === 0 ? `✅ Готово: ${label}` : `❌ Ошибка (код ${code}): ${label}`);
    activeJob = null;
  });
  return true;
}

function writeHelperScripts() {
  fs.writeFileSync(
    '/tmp/tts.py',
    [
      'import asyncio, sys, edge_tts',
      'async def main():',
      '    text = open(sys.argv[1], encoding="utf-8").read().strip()',
      '    if not text: raise SystemExit("Empty script.txt")',
      '    await edge_tts.Communicate(text, sys.argv[2], rate=sys.argv[3]).save(sys.argv[4])',
      '    print("Saved voice:", sys.argv[4])',
      'asyncio.run(main())',
    ].join('\n')
  );
  fs.writeFileSync(
    '/tmp/whisper_sync.py',
    [
      'import json, sys',
      'from faster_whisper import WhisperModel',
      'model = WhisperModel("base", device="cpu", compute_type="int8")',
      'segments, _ = model.transcribe(sys.argv[1], word_timestamps=True)',
      'words = []',
      'for s in segments:',
      '    for w in (s.words or []):',
      '        words.append({"word": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)})',
      'with open(sys.argv[2], "w", encoding="utf-8") as f:',
      '    json.dump(words, f, ensure_ascii=False, indent=2)',
      'print(f"Saved {len(words)} words to {sys.argv[2]}")',
    ].join('\n')
  );
}

const HTML = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<title>Mobile AI Studio</title>
<style>
  * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; padding: 12px; background: #0d1117; color: #f0f6fc; padding-bottom: 40px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { font-size: 12px; color: #8b949e; margin-bottom: 12px; }
  .card { background: #161b22; border: 1px solid #30363d; border-radius: 14px; padding: 13px; margin-bottom: 12px; }
  .title { font-size: 13px; font-weight: 700; color: #8b949e; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 10px; }
  .btn { display: block; width: 100%; padding: 14px 10px; border: 0; border-radius: 11px; font-size: 15px; font-weight: 700; text-align: center; text-decoration: none; cursor: pointer; margin-bottom: 8px; color: #fff; }
  .btn:last-child { margin-bottom: 0; }
  .green { background: #238636; }
  .blue { background: #1f6feb; }
  .purple { background: #8957e5; }
  .gray { background: #21262d; color: #e6edf3; border: 1px solid #30363d; }
  .red { background: #da3633; }
  .row { display: flex; gap: 8px; margin-bottom: 8px; }
  .row:last-child { margin-bottom: 0; }
  .row > * { flex: 1; margin-bottom: 0; }
  textarea, select, input[type=number], input[type=file] {
    width: 100%; padding: 11px; background: #0d1117; border: 1px solid #30363d;
    border-radius: 10px; color: #f0f6fc; font-size: 14px; margin-bottom: 8px;
  }
  textarea { min-height: 110px; resize: vertical; }
  pre { background: #010409; padding: 10px; border-radius: 10px; font-size: 12px; overflow-x: auto; max-height: 220px; white-space: pre-wrap; margin: 0 0 8px; color: #9ecbff; border: 1px solid #21262d; }
  video, img.still { width: 100%; border-radius: 10px; margin: 8px 0; background: #000; display: block; }
  .item { border-bottom: 1px solid #30363d; padding-bottom: 12px; margin-bottom: 12px; }
  .item:last-child { border-bottom: 0; margin-bottom: 0; padding-bottom: 0; }
  .pill { display: inline-block; padding: 3px 8px; border-radius: 99px; font-size: 12px; background: #21262d; color: #8b949e; }
  .busy { background: #9e6a03; color: #fff; }
</style>
</head>
<body>
  <h1>🎬 Mobile AI Studio</h1>
  <div class="sub">Диск: <span id="disk">...</span> • <span id="badge" class="pill">Ожидание</span></div>

  <div class="card">
    <div class="title">1. ИИ-Ассистент (OpenCode + DeepSeek)</div>
    <a class="btn green" href="${getOpenCodeUrl()}" target="_blank">💬 Открыть чат DeepSeek</a>
    <div class="row">
      <button class="btn gray" onclick="act('restart_ai')">🔄 Перезапуск чата</button>
      <button class="btn gray" onclick="act('npm_i')">📦 npm install</button>
    </div>
    <div class="sub" style="margin:6px 0 0">Пароль чата: <b>studio123</b> • Внутри чата: <b>/connect</b> → DeepSeek</div>
  </div>

  <div class="card">
    <div class="title">2. Сценарий, Озвучка и Тайминги</div>
    <textarea id="scriptBox" placeholder="Вставь сюда английский сценарий..."></textarea>
    <div class="row">
      <select id="voice">
        <option value="en-US-AndrewNeural">Andrew (US, спокойный)</option>
        <option value="en-US-BrianNeural">Brian (US, глубокий)</option>
        <option value="en-GB-RyanNeural">Ryan (UK, документальный)</option>
        <option value="en-US-AvaNeural">Ava (US, женский)</option>
      </select>
      <select id="rate">
        <option value="+0%">Скорость 1.0x</option>
        <option value="+5%" selected>Скорость +5%</option>
        <option value="+10%">Скорость +10%</option>
      </select>
    </div>
    <div class="row">
      <button class="btn gray" onclick="saveScript()">💾 Сохранить текст</button>
      <button class="btn purple" onclick="genTTS()">🗣️ Озвучить (MP3)</button>
    </div>
    <button class="btn blue" onclick="act('whisper')">📝 Разбить голос по словам (words.json)</button>
    <div class="sub" style="margin:10px 0 6px">Или залей свой файл с телефона (voice.mp3, scenes.json, картинка):</div>
    <input id="fileInput" type="file" />
    <button class="btn gray" onclick="uploadFile()">⬆️ Загрузить файл в проект</button>
  </div>

  <div class="card">
    <div class="title">3. Проверка и Рендер</div>
    <div class="row">
      <button class="btn gray" onclick="act('tsc')">✅ Проверить код</button>
      <button class="btn gray" onclick="act('probe')">🔍 Проверить MP4</button>
    </div>
    <div class="row">
      <input id="frameNum" type="number" value="0" min="0" placeholder="Кадр №" style="max-width:110px" />
      <button class="btn blue" onclick="renderStill()">🖼️ Превью кадра</button>
    </div>
    <button class="btn blue" onclick="act('test')">🎬 Тест 15 сек (test.mp4)</button>
    <div class="row">
      <button class="btn green" onclick="act('short')">📱 Shorts (1 мин)</button>
      <button class="btn green" onclick="act('long')">🎥 10 минут</button>
    </div>
    <button class="btn red" id="stopBtn" style="display:none;margin-top:8px" onclick="act('stop')">🛑 Остановить процесс</button>
  </div>

  <div class="card">
    <div class="title">4. Лог работы</div>
    <pre id="logs">Загрузка...</pre>
    <div class="row">
      <button class="btn gray" onclick="copyLogs()">📋 Копировать лог</button>
      <button class="btn gray" onclick="act('clean')">🧹 Очистить кэш</button>
    </div>
  </div>

  <div class="card">
    <div class="title">5. Готовые видео и кадры (out/)</div>
    <div id="outFiles">Пока пусто</div>
  </div>

  <div class="card">
    <div class="title">6. Файлы проекта (studio/public/)</div>
    <div id="pubFiles">Пока пусто</div>
  </div>

<script>
let scriptLoaded = false;
async function api(url, opts) {
  const r = await fetch(url, opts);
  return r;
}
async function saveScript() {
  const text = document.getElementById('scriptBox').value;
  const r = await api('/api/script', { method: 'POST', body: text });
  alert(await r.text());
  refresh();
}
async function genTTS() {
  const text = document.getElementById('scriptBox').value;
  await api('/api/script', { method: 'POST', body: text });
  const v = encodeURIComponent(document.getElementById('voice').value);
  const rt = encodeURIComponent(document.getElementById('rate').value);
  await api('/api/action?type=tts&voice=' + v + '&rate=' + rt, { method: 'POST' });
  refresh();
}
async function renderStill() {
  const f = document.getElementById('frameNum').value || 0;
  await api('/api/action?type=still&frame=' + encodeURIComponent(f), { method: 'POST' });
  refresh();
}
async function uploadFile() {
  const f = document.getElementById('fileInput').files[0];
  if (!f) return alert('Выбери файл');
  const r = await api('/api/upload?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
  alert(await r.text());
  refresh();
}
async function act(type) {
  await api('/api/action?type=' + encodeURIComponent(type), { method: 'POST' });
  refresh();
}
async function delItem(btn) {
  const dir = btn.dataset.dir;
  const name = btn.dataset.name;
  if (!confirm('Удалить ' + name + '?')) return;
  await api('/api/delete?dir=' + encodeURIComponent(dir) + '&name=' + encodeURIComponent(name), { method: 'POST' });
  refresh();
}
async function copyLogs() {
  const txt = document.getElementById('logs').textContent;
  await navigator.clipboard.writeText(txt);
  alert('Лог скопирован — можешь вставить в чат DeepSeek');
}
async function refresh() {
  const s = await (await api('/api/status')).json();
  if (!scriptLoaded && s.script !== undefined) {
    document.getElementById('scriptBox').value = s.script;
    scriptLoaded = true;
  }
  document.getElementById('disk').textContent = s.disk;
  const badge = document.getElementById('badge');
  badge.textContent = s.running ? 'Работает: ' + s.jobLabel : 'Свободен';
  badge.className = s.running ? 'pill busy' : 'pill';
  document.getElementById('stopBtn').style.display = s.running ? 'block' : 'none';
  document.getElementById('logs').textContent = s.logs.join(String.fromCharCode(10));

  const outBox = document.getElementById('outFiles');
  if (!s.outFiles.length) {
    outBox.textContent = 'Пока нет видео или кадров';
  } else {
    outBox.innerHTML = '';
    s.outFiles.forEach((f) => {
      const div = document.createElement('div');
      div.className = 'item';
      const u = '/media/' + encodeURIComponent(f.name);
      let preview = '';
      if (f.name.endsWith('.mp4')) preview = '<video controls playsinline preload="metadata" src="' + u + '"></video>';
      else if (f.name.endsWith('.png') || f.name.endsWith('.jpg')) preview = '<img class="still" src="' + u + '" />';
      div.innerHTML = '<b>' + f.name + '</b> <span class="pill">' + f.mb + ' MB</span>' + preview +
        '<div class="row"><a class="btn blue" download="' + f.name + '" href="' + u + '">⬇️ Скачать</a>' +
        '<button class="btn red" data-dir="out" data-name="' + f.name + '" onclick="delItem(this)">🗑️</button></div>';
      outBox.appendChild(div);
    });
  }

  const pubBox = document.getElementById('pubFiles');
  if (!s.pubFiles.length) {
    pubBox.textContent = 'Пусто';
  } else {
    pubBox.innerHTML = '';
    s.pubFiles.forEach((f) => {
      const div = document.createElement('div');
      div.className = 'item';
      div.innerHTML = '<div class="row" style="align-items:center"><div><b>' + f.name + '</b> <span class="pill">' + f.mb + ' MB</span></div>' +
        '<button class="btn red" style="max-width:64px;padding:8px" data-dir="pub" data-name="' + f.name + '" onclick="delItem(this)">🗑️</button></div>';
      pubBox.appendChild(div);
    });
  }
}
refresh();
setInterval(refresh, 2500);
</script>
</body>
</html>`;

function readFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((n) => !n.startsWith('.') && fs.statSync(path.join(dir, n)).isFile())
    .map((n) => ({ name: n, mb: (fs.statSync(path.join(dir, n)).size / 1048576).toFixed(2) }));
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');

  if (req.method === 'GET' && u.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(HTML);
  }

  if (req.method === 'GET' && u.pathname === '/api/status') {
    const scriptPath = path.join(PUB_DIR, 'script.txt');
    const script = fs.existsSync(scriptPath) ? fs.readFileSync(scriptPath, 'utf8') : '';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      running: Boolean(activeJob),
      jobLabel: activeJob ? activeJob.label : '',
      disk: getDiskFree(),
      logs,
      script,
      outFiles: readFiles(OUT_DIR),
      pubFiles: readFiles(PUB_DIR),
    }));
  }

  if (req.method === 'POST' && u.pathname === '/api/script') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      fs.writeFileSync(path.join(PUB_DIR, 'script.txt'), body, 'utf8');
      pushLog('💾 Сохранён studio/public/script.txt');
      res.writeHead(200);
      res.end('Сценарий сохранён');
    });
    return;
  }

  if (req.method === 'POST' && u.pathname === '/api/upload') {
    const name = path.basename(u.searchParams.get('name') || 'upload.bin');
    req.pipe(fs.createWriteStream(path.join(PUB_DIR, name))).on('finish', () => {
      pushLog(`📁 Загружен файл: studio/public/${name}`);
      res.writeHead(200);
      res.end('Загружено: ' + name);
    });
    return;
  }

  if (req.method === 'POST' && u.pathname === '/api/delete') {
    const dir = u.searchParams.get('dir') === 'pub' ? PUB_DIR : OUT_DIR;
    const name = path.basename(u.searchParams.get('name') || '');
    const target = path.join(dir, name);
    if (fs.existsSync(target)) fs.unlinkSync(target);
    res.writeHead(200);
    return res.end('ok');
  }

  if (req.method === 'POST' && u.pathname === '/api/action') {
    const t = u.searchParams.get('type');
    if (t === 'stop' && activeJob) {
      activeJob.proc.kill('SIGKILL');
      activeJob = null;
      pushLog('🛑 Процесс остановлен');
    } else if (t === 'restart_ai') {
      runCmd('Перезапуск OpenCode', 'export PATH="$HOME/.opencode/bin:$HOME/.local/bin:$PATH"; pkill -f "opencode web" || true; sleep 1; nohup env OPENCODE_SERVER_PASSWORD="${OPENCODE_PASSWORD:-studio123}" opencode web --port 4096 --hostname 0.0.0.0 > /tmp/opencode.log 2>&1 &');
    } else if (t === 'npm_i') {
      runCmd('Установка пакетов (npm install)', 'cd studio && npm install');
    } else if (t === 'tsc') {
      runCmd('Проверка TypeScript', 'cd studio && npx tsc --noEmit');
    } else if (t === 'tts') {
      writeHelperScripts();
      const voice = (u.searchParams.get('voice') || 'en-US-AndrewNeural').replace(/[^a-zA-Z0-9_-]/g, '');
      const rate = (u.searchParams.get('rate') || '+5%').replace(/[^0-9%+-]/g, '');
      runCmd('Озвучка Edge-TTS', `.venv/bin/python /tmp/tts.py studio/public/script.txt "${voice}" "${rate}" studio/public/voice.mp3`);
    } else if (t === 'whisper') {
      writeHelperScripts();
      runCmd('Тайминги Whisper (words.json)', 'AUDIO=$(ls studio/public/voice.* 2>/dev/null | head -n 1); test -n "$AUDIO" && .venv/bin/python /tmp/whisper_sync.py "$AUDIO" studio/public/words.json');
    } else if (t === 'still') {
      const f = parseInt(u.searchParams.get('frame') || '0', 10) || 0;
      runCmd(`Превью кадра #${f}`, `cd studio && npx remotion still LongForm ../out/still_${f}.png --frame=${f} --gl=angle --angle=swiftshader`);
    } else if (t === 'test') {
      runCmd('Тест 15 сек', 'cd studio && npx tsc --noEmit && npx remotion render LongForm ../out/test.mp4 --frames=0-450 --gl=angle --angle=swiftshader --crf=20');
    } else if (t === 'short') {
      runCmd('Рендер Shorts', 'cd studio && npx tsc --noEmit && npx remotion render ShortClip ../out/short.mp4 --gl=angle --angle=swiftshader --crf=18');
    } else if (t === 'long') {
      runCmd('Рендер 10 мин (LongForm)', 'cd studio && npx tsc --noEmit && npx remotion render LongForm ../out/final.mp4 --gl=angle --angle=swiftshader --crf=18');
    } else if (t === 'probe') {
      runCmd('Проверка MP4 (ffprobe)', 'for f in out/*.mp4; do echo "=== $f ==="; ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_type,width,height,r_frame_rate -of default=noprint_wrappers=1 "$f"; done');
    } else if (t === 'clean') {
      runCmd('Очистка кэша', 'rm -rf /tmp/remotion-* studio/.remotion studio/node_modules/.cache out/*.png');
    }
    res.writeHead(200);
    return res.end('ok');
  }

  if (req.method === 'GET' && u.pathname.startsWith('/media/')) {
    const name = path.basename(decodeURIComponent(u.pathname.slice(7)));
    const filePath = path.join(OUT_DIR, name);
    if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end('Not found'); }
    const stat = fs.statSync(filePath);
    const mime = name.endsWith('.mp4') ? 'video/mp4' : name.endsWith('.png') ? 'image/png' : 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
      const [s, e] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(s, 10);
      const end = e ? parseInt(e, 10) : stat.size - 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': mime,
      });
      return fs.createReadStream(filePath, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': mime });
    return fs.createReadStream(filePath).pipe(res);
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '0.0.0.0', () => console.log(`Mobile Studio UI on :${PORT}`));
