"""Builds assets/social-preview.png (1280 x 640), the image GitHub shows when the repository is shared.
Upload it under Settings > General > Social preview. Run from the repository root AFTER python3 tools/screenshots.py:
    python3 tools/make-social-preview.py            (needs Playwright with Chromium and Pillow)"""
import asyncio, base64, io, os
from playwright.async_api import async_playwright
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); A = os.path.join(REPO, 'assets'); rd = lambda *p: open(os.path.join(REPO, *p), encoding='utf-8').read()
def cloud_b64():  # just the cube from the byte-map screenshot (its canvas area), without the panel UI around it
    from PIL import Image
    im = Image.open(os.path.join(REPO, 'images', 'byte-map-random.png')).convert('RGB').crop((250, 96, 900, 604)); buf = io.BytesIO(); im.save(buf, 'PNG'); return base64.b64encode(buf.getvalue()).decode()
HTML = """<body style="margin:0;width:1280px;height:640px;overflow:hidden;background:#070b11;font-family:Inter,'Segoe UI',system-ui,sans-serif;color:#eef6f4;position:relative">
<div style="position:absolute;inset:0;background:radial-gradient(60% 80% at 15% 20%,rgba(112,224,191,.16),transparent 70%),radial-gradient(50% 70% at 90% 85%,rgba(122,140,255,.18),transparent 70%)"></div>
<div style="position:absolute;inset:0;background-image:linear-gradient(rgba(112,224,191,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(112,224,191,.05) 1px,transparent 1px);background-size:48px 48px;-webkit-mask-image:radial-gradient(70% 90% at 30% 40%,#000,transparent)"></div>
<div style="position:absolute;right:-40px;top:70px;width:640px;height:500px;background:url(data:image/png;base64,__CLOUD__) 50% 50%/cover;-webkit-mask-image:radial-gradient(closest-side,#000 55%,transparent);opacity:.95"></div>
<div style="position:absolute;left:72px;top:96px;width:620px">__LOGO__</div>
<div style="position:absolute;left:72px;top:250px;width:620px;font-size:46px;line-height:1.12;font-weight:700;letter-spacing:-.5px">Static file forensics,<br><span style="color:#70e0bf">right in your browser.</span></div>
<div style="position:absolute;left:72px;top:400px;width:600px;font-size:22px;line-height:1.5;color:#a9bbc0">Fingerprints, evidence, a 3D byte map and a transparent assessment. Nothing uploaded. Nothing executed.</div>
<div style="position:absolute;left:72px;top:520px;display:flex;gap:12px;font:600 15px ui-monospace,Menlo,Consolas,monospace;letter-spacing:.5px">
<span style="border:1px solid #2f5b50;color:#70e0bf;padding:9px 16px;border-radius:999px;background:rgba(112,224,191,.07)">STATIC ONLY</span><span style="border:1px solid #34446a;color:#b9c8ff;padding:9px 16px;border-radius:999px;background:rgba(122,140,255,.08)">NO BACKEND</span><span style="border:1px solid #3d4a55;color:#c3d0d4;padding:9px 16px;border-radius:999px">ZERO DEPENDENCIES</span></div></body>"""
async def main():
    logo = rd('assets', 'logo.svg').replace('<svg ', '<svg width="560" ', 1)
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1280, 'height': 640})
        await pg.set_content(HTML.replace('__LOGO__', logo).replace('__CLOUD__', cloud_b64())); await pg.wait_for_timeout(500)
        out = os.path.join(A, 'social-preview.png'); await pg.screenshot(path=out); await b.close()
    try:
        from PIL import Image; before = os.path.getsize(out); Image.open(out).convert('RGB').quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(out, optimize=True); print('compressed %dKB -> %dKB' % (before // 1024, os.path.getsize(out) // 1024))
    except ImportError: pass
    print('wrote assets/social-preview.png')
asyncio.run(main())
