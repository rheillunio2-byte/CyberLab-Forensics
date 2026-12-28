"""Regenerates the README screenshots in images/ (headless Chromium via Playwright).
Run from the repository root: python3 tools/screenshots.py
Only the built-in, inert demo specimens are used; no real malware is involved."""
import asyncio, os, random, socket, subprocess, sys, tempfile, time
from playwright.async_api import async_playwright
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); APP = os.path.join(REPO, 'cyberlab-forensics'); OUT = os.path.join(REPO, 'images')
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
async def shot(pg, name, section, max_h=980):
    el = pg.locator('#' + section); await el.scroll_into_view_if_needed(); await pg.wait_for_timeout(500)
    # fixed overlays (floating nav, toasts) would land mid-page in a full-page capture
    await pg.evaluate("[...document.querySelectorAll('body *')].filter(e => getComputedStyle(e).position === 'fixed').forEach(e => e.style.setProperty('display', 'none', 'important'))")
    box = await el.bounding_box(); top = max(0, box['y'] - 8)
    await pg.screenshot(path=os.path.join(OUT, name), full_page=True, clip={'x': 0, 'y': top + await pg.evaluate('window.scrollY'), 'width': 1280, 'height': min(max_h, box['height'] + 16)}); print('wrote', name)
    await pg.evaluate("[...document.querySelectorAll('body *')].filter(e => e.style.display === 'none').forEach(e => e.style.removeProperty('display'))")
async def main():
    os.makedirs(OUT, exist_ok=True); port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1', '--directory', APP], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); pg = await (await b.new_context(viewport={'width': 1280, 'height': 900})).new_page()
            await pg.goto(f'http://127.0.0.1:{port}/index.html'); await pg.wait_for_timeout(2800)  # let the logo's draw-in animation finish
            await pg.screenshot(path=os.path.join(OUT, 'main.png'), clip={'x': 0, 'y': 0, 'width': 1280, 'height': 900}); print('wrote main.png')
            await shot(pg, 'analyze.png', 'analyze', 760)
            await pg.click('#demo-btn-2'); await pg.wait_for_timeout(2500); await pg.click('[data-view=specimen]'); await pg.wait_for_timeout(600)
            await shot(pg, 'specimen.png', 'specimen', 1000)
            await pg.click('button[data-tab=assess]'); await pg.wait_for_timeout(500); await shot(pg, 'assessment.png', 'specimen', 1250)
            await pg.click('button[data-tab=hex]'); await pg.fill('#hx-find', 'WriteProcessMemory'); await pg.click('#hx-find-b'); await pg.wait_for_timeout(500); await shot(pg, 'hex-viewer.png', 'specimen', 900)
            await pg.click('[data-view=behavior]'); await pg.wait_for_timeout(900); await shot(pg, 'behavior.png', 'behavior', 1150)
            await pg.click('[data-view=reports]'); await pg.wait_for_timeout(500); await pg.fill('#analyst-notes', 'Demo specimen. Built-in inert text used for documentation screenshots.'); await shot(pg, 'reports.png', 'reports', 1000)
            await pg.click('#save-case'); await pg.wait_for_timeout(300); await pg.fill('#sv-name', 'Demo case'); await pg.fill('#sv-ref', 'CASE-DEMO-001'); await pg.click('#modal .action.primary'); await pg.wait_for_timeout(900)
            await pg.click('.exam-row .action >> text=OPEN'); await pg.wait_for_timeout(500); await shot(pg, 'cases.png', 'reports', 1250)
            # the 3D byte map for two very different synthetic files: the same viewer, very different shapes
            tmp = tempfile.mkdtemp(); random.seed(5)
            files = {'byte-map-random.png': ('random.bin', random.randbytes(300000)), 'byte-map-text.png': ('plain.txt', (b'The quick brown fox jumps over the lazy dog while reading a long plain text document. ' * 4000)[:300000])}
            for out, (fname, data) in files.items():
                path = os.path.join(tmp, fname); open(path, 'wb').write(data)
                await pg.click('[data-view=analyze]'); await pg.set_input_files('input[type=file]', path)
                await pg.wait_for_function("n => { const e = document.getElementById('file-name'); return e && e.textContent === n; }", arg=fname, timeout=30000); await pg.wait_for_timeout(500)
                await pg.click('[data-view=specimen]'); await pg.click('button[data-tab=map]'); await pg.wait_for_selector('#bm-loading', state='hidden', timeout=30000)
                if await pg.get_attribute('#bm-auto', 'aria-pressed') == 'true': await pg.click('#bm-auto')
                await pg.click('#bm-reset'); await pg.wait_for_timeout(600)
                if await pg.locator('#bm-hot tbody tr').count(): await pg.click('#bm-hot tbody tr:nth-child(2) button:has-text("SHOW")'); await pg.wait_for_timeout(300)  # show the inspector with a selected point
                await pg.locator('[data-p=map] .panel').scroll_into_view_if_needed(); await pg.evaluate("[...document.querySelectorAll('body *')].filter(e => getComputedStyle(e).position === 'fixed').forEach(e => e.style.setProperty('display', 'none', 'important'))")
                await pg.locator('[data-p=map] .panel').screenshot(path=os.path.join(OUT, out)); print('wrote', out)
                await pg.evaluate("[...document.querySelectorAll('body *')].filter(e => e.style.display === 'none').forEach(e => e.style.removeProperty('display'))")
            await b.close()
    finally: srv.terminate()
def compress():
    try: from PIL import Image
    except ImportError: print('Pillow not installed: skipping PNG compression'); return
    for f in sorted(os.listdir(OUT)):
        if f.endswith('.png'):
            path = os.path.join(OUT, f); before = os.path.getsize(path); im = Image.open(path).convert('RGB').quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE); im.save(path, optimize=True); print('compressed %s %dKB -> %dKB' % (f, before // 1024, os.path.getsize(path) // 1024))
asyncio.run(main()); compress()
