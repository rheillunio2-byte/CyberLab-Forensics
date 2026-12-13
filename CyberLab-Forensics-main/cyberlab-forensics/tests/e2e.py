"""End-to-end browser test (headless Chromium via Playwright). Run: python3 tests/e2e.py
Uses only harmless synthetic files. Starts its own static server; nothing is uploaded anywhere."""
import asyncio, os, subprocess, sys, tempfile, time, socket
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
checks = []
def check(name, ok, extra=''):
    checks.append(ok); print(('PASS ' if ok else 'FAIL ') + name + (' -> ' + str(extra) if (extra != '' and not ok) else ''))

async def main():
    port = free_port(); srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.2)
    tmp = tempfile.mkdtemp()
    pe = bytearray(2048); pe[0:2] = b'MZ'; pe[0x3c] = 0x80; pe[0x80:0x84] = b'PE\0\0'
    payload = b'ping http://203.0.113.9/a then https://download.somehost.net/x and run mimikatz, also cmd.exe regsvr32 URLDownloadToFile'
    pe[1000:1000 + len(payload)] = payload
    mimi_off = 1000 + payload.index(b'mimikatz')
    open(os.path.join(tmp, 'notes.txt'), 'wb').write(bytes(pe))
    evil = '<img src=x onerror=window.__xss=1>.txt'
    open(os.path.join(tmp, evil), 'wb').write(b'hello <script>window.__xss=2</script> mimikatz\n')
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1280, 'height': 1000})
            errs = []; dialogs = []
            pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None); pg.on('dialog', lambda d: (dialogs.append(d.message), asyncio.ensure_future(d.dismiss())))
            await pg.goto(f'http://127.0.0.1:{port}/index.html'); await pg.wait_for_timeout(300)
            await pg.set_input_files('input[type=file]', os.path.join(tmp, 'notes.txt')); await pg.wait_for_timeout(2500)
            body = await pg.inner_text('#specimen-data')
            check('info: SHA-1 and SHA-512 shown', 'SHA-1' in body and 'SHA-512' in body)
            check('info: extension-vs-signature mismatch shown', 'MISMATCH' in body.upper() and 'BYTES SAY' in body.upper())
            check('info: header and footer hex rows rendered', await pg.locator('[data-p=info] .hx-row').count() >= 8, await pg.locator('[data-p=info] .hx-row').count())
            check('info: processing timestamps present', 'Analysis time (UTC)' in body)
            # banner action: copy technical summary must work (regression: it once called a removed function)
            await pg.context.grant_permissions(['clipboard-read', 'clipboard-write']); await pg.click('text=COPY TECHNICAL SUMMARY'); await pg.wait_for_timeout(400)
            clip = await pg.evaluate('navigator.clipboard.readText()'); check('banner: COPY TECHNICAL SUMMARY copies a real report', 'CYBERLAB STATIC ANALYSIS REPORT' in clip and 'NOT EXECUTED' in clip, clip[:80])
            # hex viewer
            await pg.click('button[data-tab=hex]'); await pg.wait_for_timeout(400)
            check('hex: first page has 16 rows', await pg.locator('#hx-view .hx-row').count() == 16, await pg.locator('#hx-view .hx-row').count())
            first = await pg.inner_text('#hx-view .hx-row >> nth=0'); check('hex: offset column and MZ bytes', first.startswith('00000000') and '4D' in first and '5A' in first, first)
            await pg.fill('#hx-go', '0x80'); await pg.press('#hx-go', 'Enter'); await pg.wait_for_timeout(300)
            marked = await pg.locator('#hx-view .hb.mk').all_inner_texts(); check('hex: go-to highlights the byte at 0x80 (P = 50)', marked == ['50'], marked)
            await pg.fill('#hx-go', 'zzz'); await pg.click('#hx-go-b'); check('hex: invalid offset is rejected with a message', 'Enter an offset' in await pg.inner_text('#hx-status'))
            await pg.fill('#hx-find', 'mimikatz'); await pg.click('#hx-find-b'); await pg.wait_for_timeout(500)
            asc = ''.join(await pg.locator('#hx-view .hx-ascii span.mk').all_inner_texts()); check('hex: find highlights exactly "mimikatz"', asc == 'mimikatz', asc)
            check('hex: find reports the right offset', ('0x%X' % mimi_off) in await pg.inner_text('#hx-status'), await pg.inner_text('#hx-status'))
            await pg.select_option('#hx-mode', 'hex'); await pg.fill('#hx-find', '4D 5A'); await pg.click('#hx-find-b'); await pg.wait_for_timeout(300)
            check('hex: search wraps to the start for a pattern behind the cursor', 'wrapped' in await pg.inner_text('#hx-status'), await pg.inner_text('#hx-status'))
            await pg.fill('#hx-find', 'zz'); await pg.click('#hx-find-b'); check('hex: bad hex pattern rejected', 'hex digits' in await pg.inner_text('#hx-status'))
            await pg.fill('#hx-find', '00 00 00 00 DE AD BE EF'); await pg.click('#hx-find-b'); await pg.wait_for_timeout(300); check('hex: absent pattern reports not found', 'Not found' in await pg.inner_text('#hx-status'))
            check('hex: START is disabled when already on the first page', await pg.locator('#hx-start').is_disabled()); await pg.focus('#hx-view'); await pg.keyboard.press('PageDown'); await pg.wait_for_timeout(300)
            check('hex: PageDown moves one page by keyboard', (await pg.inner_text('#hx-view .hx-row >> nth=0')).startswith('00000100'))
            await pg.keyboard.press('End'); await pg.wait_for_timeout(300); check('hex: End reaches the last page and disables NEXT', await pg.locator('#hx-next').is_disabled())
            # evidence -> hex
            await pg.click('button[data-tab=assess]'); await pg.wait_for_timeout(300)
            check('assess: indicator search box present', await pg.locator('#ind-q').count() == 1)
            total = await pg.locator('#ind-list .ind-card:visible').count()
            await pg.fill('#ind-q', 'mimikatz'); await pg.wait_for_timeout(400); narrowed = await pg.locator('#ind-list .ind-card:visible').count()
            check('assess: search narrows the findings', 0 < narrowed < total, (total, narrowed))
            await pg.select_option('#ind-sev', 'low'); await pg.wait_for_timeout(300); lows = await pg.locator('#ind-list .ind-card:visible').all_inner_texts(); check('assess: severity filter combines with the search (only low-severity findings whose context mentions the term)', all('low' in t.lower() for t in lows) and len(lows) < narrowed + 1, lows)
            await pg.fill('#ind-q', 'zzzzqq'); await pg.wait_for_timeout(300); check('assess: no matches shows an empty state', await pg.locator('#ind-list .ind-card:visible').count() == 0 and 'No indicators match' in await pg.inner_text('#ind-more'))
            await pg.select_option('#ind-sev', 'all'); await pg.fill('#ind-q', ''); await pg.wait_for_timeout(300); check('assess: clearing filters restores every finding', await pg.locator('#ind-list .ind-card:visible').count() == total)
            card = pg.locator('#ind-list .ind-card', has_text='mimikatz').first; await card.locator('summary').click(); await pg.wait_for_timeout(200)
            await card.locator('button', has_text='VIEW IN HEX').first.click(); await pg.wait_for_timeout(600)
            asc = ''.join(await pg.locator('#hx-view .hx-ascii span.mk').all_inner_texts()); check('evidence: VIEW IN HEX lands on the exact bytes', asc.lower() == 'mimikatz', asc)
            # strings offset link
            await pg.click('button[data-tab=strings]'); await pg.wait_for_timeout(500); check('strings: offsets are links into the hex viewer', await pg.locator('#str-list button.off').count() >= 1)
            await pg.locator('#str-list button.off').first.click(); await pg.wait_for_timeout(500); check('strings: link opens the hex tab', await pg.locator('#hx-view .hx-row').count() >= 1)
            # hostile file name and content
            await pg.click('[data-view=analyze]'); await pg.wait_for_timeout(300)
            await pg.set_input_files('input[type=file]', os.path.join(tmp, evil)); await pg.wait_for_timeout(2500)
            check('security: markup in file name/content creates no elements', await pg.locator('img[src=x]').count() == 0 and await pg.locator('#specimen-data script').count() == 0)
            check('security: no script ran and no dialogs appeared', (await pg.evaluate('window.__xss || 0')) == 0 and not dialogs, dialogs)
            check('security: name displayed literally', '<img src=x' in await pg.inner_text('#file-name'))
            check('no JavaScript errors', not errs, errs)
            await b.close()
    finally:
        srv.terminate()
    print('\n%d/%d browser checks passed' % (sum(checks), len(checks))); sys.exit(0 if all(checks) else 1)
asyncio.run(main())
