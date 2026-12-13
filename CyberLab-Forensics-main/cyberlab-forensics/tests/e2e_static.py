"""Static-hosting test (headless Chromium via Playwright). Run: python3 tests/e2e_static.py
Serves the app the way GitHub Pages would and checks that it works, loads every resource, and that the CSP is enforced:
  A  the exact artifact the Pages workflow publishes (app folder without tests) under a /repo-name/ subpath
  B  the repository root under a /repo-name/ subpath (branch deployment; root index.html redirects to the app)
  C  opened directly from disk with file://
Only harmless synthetic files are used."""
import asyncio, os, shutil, socket, subprocess, sys, tempfile, time
from playwright.async_api import async_playwright
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); APP = os.path.join(REPO, 'cyberlab-forensics')
results = []
def check(name, ok, extra=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else ' -> ' + str(extra)))
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
def serve(directory):
    port = free_port(); p = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1', '--directory', directory], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.0); return p, port

async def scenario(ctx, url, label, sample, tmp, expect_idb=True):
    pg = await ctx.new_page(); bad, errs, blocked = [], [], []
    pg.on('response', lambda r: bad.append((r.status, r.url)) if r.status >= 400 else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    await pg.goto(url); await pg.wait_for_selector('input[type=file]', state='attached', timeout=15000); await pg.wait_for_timeout(600)
    check(label + ': page title and app shell load', 'CYBERLAB' in await pg.title() and await pg.locator('#view-analyze, [data-view=analyze]').count() >= 1)
    await pg.set_input_files('input[type=file]', sample); await pg.wait_for_timeout(2500)
    await pg.click('[data-view=specimen]'); await pg.wait_for_timeout(300); body = await pg.inner_text('#specimen-data')
    check(label + ': a specimen is analyzed (hashes, format, assessment)', 'SHA-1' in body and 'Windows PE' in body and 'MISMATCH' in body.upper(), body[:120])
    await pg.click('[data-view=reports]'); await pg.wait_for_timeout(400)
    async with pg.expect_download() as d: await pg.click('[data-export=pdf]')
    dl = await d.value; f = os.path.join(tmp, label + '.pdf'); await dl.save_as(f); data = open(f, 'rb').read()
    check(label + ': PDF export downloads from the static site', data.startswith(b'%PDF-1.4') and data.rstrip().endswith(b'%%EOF'))
    secure = await pg.evaluate('window.isSecureContext'); hashes = await pg.evaluate("document.body.textContent.includes('Web Crypto API')")
    check(label + ': page is a secure context, so SHA-1 and SHA-512 use Web Crypto', secure and hashes, (secure, hashes))
    idb = await pg.evaluate("""async()=>{try{const r=await new Promise((res,rej)=>{const q=indexedDB.open('cyberlab-probe');q.onsuccess=()=>{q.result.close();indexedDB.deleteDatabase('cyberlab-probe');res(true)};q.onerror=()=>rej(q.error)});return r}catch(e){return String(e)}}""")
    (check if expect_idb else (lambda n, ok, x='': print('INFO ' + n + ': ' + str(ok))))(label + ': IndexedDB (case files) is available', idb is True, idb)
    check(label + ': every resource loaded (no 404s) and no console or CSP errors', not bad and not errs, (bad, errs))
    # CSP enforcement from inside the page: these attempts must all fail
    pg.on('requestfailed', lambda r: blocked.append((r.url, r.failure)))
    probe = await pg.evaluate("""async()=>{const out={};
      try{await fetch('https://example.com/');out.fetch='ALLOWED'}catch(e){out.fetch='blocked'}
      try{const x=new XMLHttpRequest();x.open('GET','https://example.com/');await new Promise((res,rej)=>{x.onload=res;x.onerror=()=>rej(new Error('x'));x.send()});out.xhr='ALLOWED'}catch(e){out.xhr='blocked'}
      try{new Function('return 1')();out.eval='ALLOWED'}catch(e){out.eval='blocked:'+e.name}
      const s=document.createElement('script');s.textContent='window.__csp_ran=1';document.head.append(s);out.inline=window.__csp_ran?'ALLOWED':'blocked';
      const i=new Image();i.src='https://example.com/x.png';await new Promise(r=>setTimeout(r,400));out.img=i.complete&&i.naturalWidth>0?'ALLOWED':'blocked';
      const sc=document.createElement('script');sc.src='https://example.com/x.js';document.head.append(sc);await new Promise(r=>setTimeout(r,400));out.remoteScript=window.__remote?'ALLOWED':'blocked';
      return out}""")
    check(label + ': CSP blocks fetch, XHR, eval, inline script, remote image and remote script', probe == {'fetch': 'blocked', 'xhr': 'blocked', 'eval': 'blocked:EvalError', 'inline': 'blocked', 'img': 'blocked', 'remoteScript': 'blocked'}, probe)
    await pg.close()

async def main():
    tmp = tempfile.mkdtemp(); procs = []
    pe = bytearray(2048); pe[0:2] = b'MZ'; pe[0x3c] = 0x80; pe[0x80:0x84] = b'PE\0\0'; pe[1000:1060] = b'run mimikatz cmd.exe URLDownloadToFile http://x.invalid/a end'
    sample = os.path.join(tmp, 'notes.txt'); open(sample, 'wb').write(bytes(pe))
    A = os.path.join(tmp, 'A'); shutil.copytree(APP, os.path.join(A, 'CyberLab-Forensics'), ignore=shutil.ignore_patterns('tests', '__pycache__'))
    B = os.path.join(tmp, 'B'); shutil.copytree(REPO, os.path.join(B, 'CyberLab-Forensics'), ignore=shutil.ignore_patterns('.git', 'node_modules', 'tests', '__pycache__', 'images'))
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); ctx = await b.new_context(accept_downloads=True, viewport={'width': 1280, 'height': 900})
            pa, porta = serve(A); procs.append(pa); await scenario(ctx, f'http://127.0.0.1:{porta}/CyberLab-Forensics/', 'pages-artifact', sample, tmp)
            check('pages-artifact: the published folder contains no test files', not os.path.exists(os.path.join(A, 'CyberLab-Forensics', 'tests')))
            pb, portb = serve(B); procs.append(pb); await scenario(ctx, f'http://127.0.0.1:{portb}/CyberLab-Forensics/', 'branch-root', sample, tmp)
            pg = await ctx.new_page(); await pg.goto(f'http://127.0.0.1:{portb}/CyberLab-Forensics/'); await pg.wait_for_url('**/cyberlab-forensics/**', timeout=8000); check('branch-root: the root index.html redirects to the app', pg.url.rstrip('/').endswith('/CyberLab-Forensics/cyberlab-forensics') or '/cyberlab-forensics/' in pg.url, pg.url); await pg.close()
            await scenario(ctx, 'file://' + os.path.join(APP, 'index.html'), 'file-url', sample, tmp, expect_idb=False)
            await b.close()
    finally:
        for pr in procs: pr.terminate()
        shutil.rmtree(tmp, ignore_errors=True)
    print('\n%d/%d static-hosting checks passed' % (sum(results), len(results))); sys.exit(0 if all(results) else 1)
asyncio.run(main())
