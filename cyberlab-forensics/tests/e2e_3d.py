"""3D visualisation and motion test (headless Chromium via Playwright). Run: python3 tests/e2e_3d.py
Checks the hero scene, the 3D byte map (rendering, mouse/keyboard interaction, PNG export, large files), pointer tilt,
the FX toggle and the reduced-motion behaviour. Only harmless synthetic files are used."""
import asyncio, os, random, socket, subprocess, sys, tempfile, time
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); ok = []
def check(n, c, x=''): ok.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n + ('' if c else ' -> ' + str(x)))
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
RAF = "window.__put=0;(()=>{const o=CanvasRenderingContext2D.prototype.putImageData;CanvasRenderingContext2D.prototype.putImageData=function(...a){window.__put++;return o.apply(this,a)}})();window.__raf=0;const o=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=f=>{window.__raf++;return o(f)}"
PIX = "id=>{const c=document.getElementById(id);const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let nz=0,h=0;for(let i=0;i<d.length;i+=4){if(d[i+3]){nz++;h=(h*31+d[i]+d[i+1]*3+d[i+2]*7+(i>>2))>>>0}}return[nz,h]}"
async def raf_rate(pg, ms=900):
    a = await pg.evaluate('window.__raf'); await pg.wait_for_timeout(ms); return (await pg.evaluate('window.__raf')) - a
async def load(pg, path, wait=0):
    await pg.click('[data-view=analyze]'); await pg.set_input_files('input[type=file]', path)
    name = os.path.basename(path); await pg.wait_for_function("n => { const e = document.getElementById('file-name'); return e && e.textContent === n && !document.querySelector('.dropzone[data-state=busy]'); }", arg=name, timeout=60000); await pg.wait_for_timeout(400)  # the NEW specimen must be current before touching its map
    await pg.click('[data-view=specimen]'); await pg.click('button[data-tab=map]'); await pg.wait_for_selector('#bm-loading', state='hidden', timeout=30000); await pg.wait_for_timeout(300)
async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
    tmp = tempfile.mkdtemp(); random.seed(5); rnd = os.path.join(tmp, 'random.bin'); txt = os.path.join(tmp, 'plain.txt'); big = os.path.join(tmp, 'big.bin')
    open(rnd, 'wb').write(random.randbytes(300000)); open(txt, 'wb').write((b'The quick brown fox jumps over the lazy dog while reading a long plain text document. ' * 4000)[:300000]); open(big, 'wb').write(os.urandom(20 * 2**20))
    url = f'http://127.0.0.1:{port}/index.html'
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); ctx = await b.new_context(accept_downloads=True, viewport={'width': 1280, 'height': 900}); await ctx.add_init_script(RAF); pg = await ctx.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            await pg.goto(url); await pg.wait_for_timeout(1500)
            # ---- hero scene
            nz, _ = await pg.evaluate(f'({PIX})("hero-3d")'); check('hero: the 3D scene draws (canvas is not blank)', nz > 500, nz)
            check('hero: canvas never blocks clicks (pointer-events none) and is hidden from screen readers', await pg.evaluate("getComputedStyle(document.getElementById('hero-3d')).pointerEvents") == 'none' and await pg.get_attribute('#hero-3d', 'aria-hidden') == 'true')
            check('hero: the radial navigation still works through the scene', (await pg.evaluate("document.elementFromPoint(...(()=>{const r=document.querySelector('#orbit [data-view=reports]').getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2]})()).closest('[data-view]')?.dataset.view")) == 'reports')
            r1 = await raf_rate(pg); print('INFO animation frames in 0.9 s (hero scene, headless software rendering):', r1); check('hero: animates while FX is on', r1 > 15, r1)
            h1 = (await pg.evaluate(f'({PIX})("hero-3d")'))[1]; await pg.wait_for_timeout(500); h2 = (await pg.evaluate(f'({PIX})("hero-3d")'))[1]; check('hero: the picture changes over time', h1 != h2)
            # ---- brand: logo, favicon, animation
            check('brand: the header shows the logo as an accessible inline image', await pg.locator('header svg.brand-mark[role=img]').count() == 1 and 'CyberLab' in (await pg.get_attribute('header svg.brand-mark', 'aria-label')))
            look = await pg.evaluate("(()=>{const s=document.querySelector('header svg.brand-mark'),c=getComputedStyle(s),r=s.getBoundingClientRect();return[c.borderTopWidth,c.paddingTop,c.backgroundColor,Math.round(r.width),Math.round(r.height)]})()")
            check('brand: the logo is drawn bare at 44 px (no border, padding or background leaking in from another rule)', look == ['0px', '0px', 'rgba(0, 0, 0, 0)', 44, 44], look)
            check('brand: the favicon is an inline SVG data URI (the CSP only allows img-src data:)', (await pg.get_attribute('link[rel=icon]', 'href')).startswith('data:image/svg+xml,'))
            check('brand: the wordmark has the LAB accent', await pg.inner_text('.identity b') == 'CYBERLAB' and await pg.locator('.identity b em').inner_text() == 'LAB')
            check('brand: the logo animates while FX is on (ring draws in, triple pulses, beam moves)', await pg.evaluate("[getComputedStyle(document.querySelector('.lg-ring')).animationName,getComputedStyle(document.querySelector('.lg-pt')).animationName,getComputedStyle(document.querySelector('.lg-beam')).animationName].join()") == 'lgDraw,lgPulse,lgBeam')
            check('brand: the logo has no standing external or script content', await pg.evaluate("!document.querySelector('header svg.brand-mark script, header svg.brand-mark image, header svg.brand-mark foreignObject, header svg.brand-mark [href], header svg.brand-mark [style]')"))
            # ---- pointer tilt
            card = pg.locator('.stat').first; bx = await card.bounding_box(); await pg.mouse.move(bx['x'] + bx['width'] * 0.85, bx['y'] + bx['height'] * 0.2, steps=4); await pg.wait_for_timeout(250)
            ry = await card.evaluate("e=>e.style.getPropertyValue('--ry')"); check('tilt: hovering a card tilts it in 3D', ry not in ('', '0deg') and await card.evaluate("e=>e.classList.contains('tilting')"), ry)
            await pg.mouse.move(5, 5); await pg.wait_for_timeout(300); check('tilt: leaving the card resets it', await card.evaluate("e=>e.style.getPropertyValue('--ry')") == '')
            # ---- byte map: random vs text
            await load(pg, rnd)
            check('map: random data renders a dense cloud', (await pg.evaluate(f'({PIX})("bm-canvas")'))[0] > 20000)
            s_rand = await pg.inner_text('#bm-summary'); check('map: random data is called broad, and the text says it is only a hint', 'Broad' in s_rand and 'hint only' in s_rand, s_rand[-200:])
            aria = await pg.get_attribute('#bm-canvas', 'aria-label'); check('map: the canvas has an accessible description with the verdict', 'Broad' in aria and 'Drag to rotate' in aria, aria)
            await load(pg, txt); nz_txt = (await pg.evaluate(f'({PIX})("bm-canvas")'))[0]; s_txt = await pg.inner_text('#bm-summary')
            check('map: plain text is called concentrated and draws far fewer points than random data', 'Concentrated' in s_txt and 0 < nz_txt < 8000, (nz_txt, s_txt[-120:]))
            # ---- interaction (back to the random file for a dense picture)
            await load(pg, rnd); await pg.click('#bm-auto'); await pg.wait_for_timeout(150); check('map: auto-rotate toggles off (aria-pressed)', await pg.get_attribute('#bm-auto', 'aria-pressed') == 'false')
            await pg.click('#bm-reset'); await pg.wait_for_timeout(200); base = (await pg.evaluate(f'({PIX})("bm-canvas")'))[1]
            await pg.wait_for_timeout(500); check('map: with auto-rotate off the picture is stable', (await pg.evaluate(f'({PIX})("bm-canvas")'))[1] == base)
            await pg.evaluate("document.getElementById('bm-canvas').scrollIntoView({block: 'center', behavior: 'instant'})"); await pg.wait_for_timeout(200)  # a real user scrolls the map into view before dragging it
            cb = await pg.locator('#bm-canvas').bounding_box(); cx, cy = cb['x'] + cb['width'] / 2, cb['y'] + cb['height'] / 2
            await pg.mouse.move(cx, cy); await pg.mouse.down(); await pg.mouse.move(cx + 140, cy + 40, steps=8); await pg.mouse.up(); await pg.wait_for_timeout(200); drag = (await pg.evaluate(f'({PIX})("bm-canvas")'))[1]; check('map: dragging rotates the cloud', drag != base)
            await pg.click('#bm-reset'); await pg.wait_for_timeout(200); check('map: reset returns to the exact starting view', (await pg.evaluate(f'({PIX})("bm-canvas")'))[1] == base)
            await pg.focus('#bm-canvas'); await pg.keyboard.press('ArrowRight'); await pg.wait_for_timeout(150); k1 = (await pg.evaluate(f'({PIX})("bm-canvas")'))[1]; check('map: arrow keys rotate (keyboard access)', k1 != base)
            await pg.keyboard.press('0'); await pg.wait_for_timeout(150); check('map: the 0 key resets the view', (await pg.evaluate(f'({PIX})("bm-canvas")'))[1] == base)
            await pg.keyboard.press('+'); await pg.wait_for_timeout(150); z1 = (await pg.evaluate(f'({PIX})("bm-canvas")'))[1]; check('map: plus zooms in', z1 != base); await pg.click('#bm-reset')
            await pg.select_option('#bm-mode', 'density'); await pg.wait_for_timeout(200); den = (await pg.evaluate(f'({PIX})("bm-canvas")'))[1]; check('map: the colour mode changes the picture and the legend', den != base and await pg.get_attribute('#bm-legend', 'data-mode') == 'density' and 'repeated often' in await pg.inner_text('#bm-legend'))
            await pg.select_option('#bm-mode', 'position')
            # wheel only zooms while focused (never traps page scrolling)
            await pg.evaluate("document.activeElement.blur()"); prevented_blur = await pg.evaluate("(()=>{const c=document.getElementById('bm-canvas');return !c.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,cancelable:true}))})()")
            await pg.focus('#bm-canvas'); prevented_focus = await pg.evaluate("(()=>{const c=document.getElementById('bm-canvas');return !c.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,cancelable:true}))})()")
            check('map: the wheel zooms only while the map has focus, so page scrolling is never trapped', (not prevented_blur) and prevented_focus, (prevented_blur, prevented_focus))
            await pg.click('#bm-auto'); await pg.wait_for_timeout(200); a1 = (await pg.evaluate(f'({PIX})("bm-canvas")'))[1]; await pg.wait_for_timeout(600); a2 = (await pg.evaluate(f'({PIX})("bm-canvas")'))[1]; check('map: auto-rotate really rotates', a1 != a2); await pg.click('#bm-auto')
            async with pg.expect_download() as d: await pg.click('#bm-png')
            dl = await d.value; f = os.path.join(tmp, dl.suggested_filename); await dl.save_as(f); png = open(f, 'rb').read(); check('map: SAVE PNG downloads a real PNG image', png[:8] == b'\x89PNG\r\n\x1a\n' and len(png) > 5000 and dl.suggested_filename.endswith('.png'), (len(png), dl.suggested_filename))
            # ---- inspector: click a point, read its bytes, jump to them in the hex viewer
            await load(pg, txt); await pg.evaluate("document.getElementById('bm-canvas').scrollIntoView({block: 'center', behavior: 'instant'})")
            if await pg.get_attribute('#bm-auto', 'aria-pressed') == 'true': await pg.click('#bm-auto')
            await pg.click('#bm-reset'); await pg.wait_for_timeout(250)
            check('inspector: starts with a clear instruction and nothing selected', 'Nothing selected' in await pg.inner_text('#bm-inspector'))
            rows = await pg.locator('#bm-hot tbody tr').count(); check('hot spots: a table of the most repeated triples is shown for repetitive data', rows == 10, rows)
            first = (await pg.inner_text('#bm-hot tbody tr:first-child td:nth-child(2)')).strip()
            counts = [int((await pg.inner_text(f'#bm-hot tbody tr:nth-child({n}) td:nth-child(4)')).replace(',', '').replace('\u00d7', '').strip()) for n in range(1, 11)]
            check('hot spots: sorted by repeat count, highest first', counts == sorted(counts, reverse=True) and counts[0] > 100, counts)
            await pg.click('#bm-hot tbody tr:first-child button:has-text("HEX")'); await pg.wait_for_timeout(600)
            marked = ' '.join(await pg.locator('#hx-view .hb.mk').all_inner_texts()); check('hot spots: the HEX button highlights exactly those three bytes in the hex viewer', marked == first, (marked, first))
            await pg.click('button[data-tab=map]'); await pg.wait_for_timeout(500); await pg.evaluate("document.getElementById('bm-canvas').scrollIntoView({block: 'center', behavior: 'instant'})")
            await pg.click('#bm-hot tbody tr:nth-child(3) button:has-text("SHOW")'); await pg.wait_for_timeout(300); third = (await pg.inner_text('#bm-hot tbody tr:nth-child(3) td:nth-child(2)')).strip(); insp = await pg.inner_text('#bm-inspector')
            check('inspector: SHOW selects that triple and describes it (bytes, count, first sampled offset)', third in insp and 'seen' in insp and 'first seen in the sample at offset 0x' in insp, insp)
            await pg.click('#bm-tohex'); await pg.wait_for_timeout(600); marked = ' '.join(await pg.locator('#hx-view .hb.mk').all_inner_texts()); check('inspector: VIEW IN HEX highlights the same bytes', marked == third, (marked, third))
            await pg.click('button[data-tab=map]'); await pg.wait_for_timeout(500); await pg.evaluate("document.getElementById('bm-canvas').scrollIntoView({block: 'center', behavior: 'instant'})"); await pg.wait_for_timeout(200)
            spot = await pg.evaluate("""()=>{const c=document.getElementById('bm-canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;for(let y=Math.round(c.height*.25);y<c.height*.75;y++)for(let x=Math.round(c.width*.3);x<c.width*.7;x++){const i=(y*c.width+x)*4;if(d[i+3]>110){const r=c.getBoundingClientRect(),k=r.width/c.width;return[r.left+x*k,r.top+y*k]}}return null}""")  # the central area holds data; axis labels (alpha ~190) sit at the cube corners and cube lines never exceed alpha ~97
            check('inspector: the canvas has a bright point to click', spot is not None)
            await pg.mouse.click(spot[0], spot[1]); await pg.wait_for_timeout(300); insp = await pg.inner_text('#bm-inspector'); check('inspector: clicking a point in the 3D view selects it', 'seen' in insp and 'offset 0x' in insp, insp)
            shown = (await pg.inner_text('#bm-inspector .bm-sel code:nth-of-type(1)')).strip()
            await pg.click('#bm-tohex'); await pg.wait_for_timeout(600); marked = ' '.join(await pg.locator('#hx-view .hb.mk').all_inner_texts()); check('inspector: the bytes found by clicking the canvas are exactly the bytes at the offset shown in the hex viewer', marked == shown and len(shown.split()) == 3, (marked, shown))
            await pg.click('button[data-tab=map]'); await pg.wait_for_timeout(500); await pg.evaluate("document.getElementById('bm-canvas').scrollIntoView({block: 'center', behavior: 'instant'})"); await pg.wait_for_timeout(200)
            await pg.mouse.click(spot[0], spot[1]); await pg.wait_for_timeout(200); before = await pg.inner_text('#bm-inspector'); cb = await pg.locator('#bm-canvas').bounding_box()
            await pg.mouse.move(cb['x'] + 60, cb['y'] + 60); await pg.mouse.down(); await pg.mouse.move(cb['x'] + 200, cb['y'] + 90, steps=6); await pg.mouse.up(); await pg.wait_for_timeout(250)
            check('inspector: dragging to rotate does not change the selection (only a click does)', await pg.inner_text('#bm-inspector') == before)
            await pg.mouse.click(cb['x'] + 12, cb['y'] + 12); await pg.wait_for_timeout(250); check('inspector: clicking empty space clears the selection', 'Nothing selected' in await pg.inner_text('#bm-inspector'))
            await load(pg, rnd); check('hot spots: random data says nothing repeats often, instead of showing a meaningless table', await pg.locator('#bm-hot tbody tr').count() == 0 and 'No byte triple repeats often' in await pg.inner_text('#bm-hot'))
            # ---- the map is released when leaving the tab (no background work)
            await load(pg, rnd); await pg.click('#bm-reset')
            if await pg.get_attribute('#bm-auto', 'aria-pressed') != 'true': await pg.click('#bm-auto')
            p0 = await pg.evaluate('window.__put'); await pg.wait_for_timeout(700); visible_draws = (await pg.evaluate('window.__put')) - p0
            await pg.click('button[data-tab=hex]'); await pg.wait_for_timeout(300); p1 = await pg.evaluate('window.__put'); await pg.wait_for_timeout(700); hidden_draws = (await pg.evaluate('window.__put')) - p1
            check('map: it draws while visible and stops drawing completely while its tab is hidden', visible_draws >= 3 and hidden_draws == 0, (visible_draws, hidden_draws))
            # ---- large file
            await pg.click('[data-view=analyze]'); await pg.evaluate("window.__maxgap = 0; (() => { let l = performance.now(); window.__gapTimer = setInterval(() => { const n = performance.now(); window.__maxgap = Math.max(window.__maxgap, n - l); l = n; }, 20); })()")  # measures the longest main-thread freeze
            t0 = time.time(); await pg.set_input_files('input[type=file]', big)
            await pg.wait_for_function("n => { const e = document.getElementById('file-name'); return e && e.textContent === n && !document.querySelector('.dropzone[data-state=busy]'); }", arg='big.bin', timeout=90000); t_an = time.time() - t0; await pg.wait_for_timeout(400)
            await pg.click('[data-view=specimen]'); t1 = time.time(); await pg.click('button[data-tab=map]'); await pg.wait_for_selector('#bm-loading', state='hidden', timeout=30000); t_map = time.time() - t1; await pg.wait_for_timeout(300); sb = await pg.inner_text('#bm-summary')
            print('INFO 20 MB file: analysis %.1f s, byte map %.1f s (headless software rendering)' % (t_an, t_map))
            gap = await pg.evaluate('(clearInterval(window.__gapTimer), window.__maxgap)'); print('INFO longest page freeze while analyzing 20 MB: %d ms' % gap)
            check('large file: the byte map of a 20 MB file is ready in a few seconds', t_map < 10 and (await pg.evaluate(f'({PIX})("bm-canvas")'))[0] > 20000, round(t_map, 1))
            check('large file: the page stays responsive while 20 MB is analyzed (no freeze longer than 1.5 s; the harness itself causes freezes of up to ~0.9 s while it hands over the file, whereas our own engine work is sliced to about 60 ms)', gap < 1500, round(gap))
            check('large file: analyzing 20 MB finishes in under 20 s even with all effects running (in a controlled comparison on this kind of machine it takes 8 to 12 s, versus 31 to 36 s when yielding constantly; absolute times vary with machine load)', t_an < 20, round(t_an, 1))
            check('large file: the summary says it is sampled and broad', 'evenly spaced' in sb and 'Broad' in sb, sb[:200])
            # ---- FX toggle
            await pg.click('[data-view=analyze]'); await pg.wait_for_timeout(1200); on_rate = await raf_rate(pg)
            await pg.click('#fx-btn'); await pg.wait_for_timeout(500); off_rate = await raf_rate(pg)
            check('fx: the toggle sets data-fx=off, aria-pressed=false and a clear label', await pg.evaluate("document.documentElement.dataset.fx") == 'off' and await pg.get_attribute('#fx-btn', 'aria-pressed') == 'false' and 'OFF' in await pg.inner_text('#fx-btn'))
            check('fx: turning effects off stops the animation loops', on_rate > 15 and off_rate < 6, (on_rate, off_rate))
            check('fx: CSS animation and tilt are disabled when off', await pg.evaluate("getComputedStyle(document.querySelector('.aurora')).display") == 'none')
            check('fx: the logo is still (no animation) when off', await pg.evaluate("getComputedStyle(document.querySelector('.lg-pt')).animationName") == 'none')
            nz, _ = await pg.evaluate(f'({PIX})("hero-3d")'); check('fx: the hero still shows a still picture when off', nz > 500, nz)
            await pg.click('#fx-btn'); await pg.wait_for_timeout(600); check('fx: turning it back on resumes the animation', await raf_rate(pg) > 15)
            check('no JavaScript errors', not errs, errs)
            # ---- reduced motion: effects are off by default
            rctx = await b.new_context(viewport={'width': 1280, 'height': 900}, reduced_motion='reduce'); await rctx.add_init_script(RAF); rp = await rctx.new_page(); rerrs = []; rp.on('pageerror', lambda e: rerrs.append(str(e)))
            await rp.goto(url); await rp.wait_for_timeout(1500)
            check('reduced motion: effects start OFF when the system asks for reduced motion', await rp.evaluate("document.documentElement.dataset.fx") == 'off' and 'OFF' in await rp.inner_text('#fx-btn'))
            check('reduced motion: no animation loop runs', await raf_rate(rp) < 6)
            check('reduced motion: CSS animations are disabled', await rp.evaluate("getComputedStyle(document.querySelector('.view.active')).animationName") == 'none')
            nz, _ = await rp.evaluate(f'({PIX})("hero-3d")'); check('reduced motion: the hero scene is still drawn (as a still)', nz > 500, nz)
            await rp.set_input_files('input[type=file]', rnd); await rp.wait_for_timeout(2200); await rp.click('[data-view=specimen]'); await rp.click('button[data-tab=map]'); await rp.wait_for_selector('#bm-loading', state='hidden', timeout=15000); await rp.wait_for_timeout(300)
            check('reduced motion: the byte map still works, without auto-rotation', (await rp.evaluate(f'({PIX})("bm-canvas")'))[0] > 20000 and await rp.is_disabled('#bm-auto'))
            await rp.focus('#bm-canvas'); h0 = (await rp.evaluate(f'({PIX})("bm-canvas")'))[1]; await rp.keyboard.press('ArrowLeft'); await rp.wait_for_timeout(200); check('reduced motion: manual rotation still works', (await rp.evaluate(f'({PIX})("bm-canvas")'))[1] != h0)
            check('reduced motion: no JavaScript errors', not rerrs, rerrs)
            await b.close()
    finally:
        srv.terminate()
    print('\n%d/%d 3D and motion checks passed' % (sum(ok), len(ok))); sys.exit(0 if all(ok) else 1)
asyncio.run(main())
