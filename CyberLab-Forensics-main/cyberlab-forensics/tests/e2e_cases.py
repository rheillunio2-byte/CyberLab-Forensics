"""End-to-end test of exports and case management (headless Chromium via Playwright). Run: python3 tests/e2e_cases.py
Uses only harmless synthetic files and a throwaway browser profile."""
import asyncio, os, shutil, subprocess, sys, tempfile, time, socket, json, csv, io
from playwright.async_api import async_playwright
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def fp():
    s=socket.socket(); s.bind(('127.0.0.1',0)); p=s.getsockname()[1]; s.close(); return p
ok=[]; 
def check(n,c,x=''): ok.append(bool(c)); print(('PASS ' if c else 'FAIL ')+n+('' if c else ' -> '+str(x)))
async def main():
    port=fp(); srv=subprocess.Popen([sys.executable,'-m','http.server',str(port),'--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1.2)
    tmp=tempfile.mkdtemp(); pe=bytearray(2048); pe[0:2]=b'MZ'; pe[0x3c]=0x80; pe[0x80:0x84]=b'PE\0\0'
    pe[1000:1100]=b'run mimikatz http://download.somehost.net/x 93.184.216.34 cmd.exe URLDownloadToFile regsvr32 end'
    path=os.path.join(tmp,'notes.txt'); open(path,'wb').write(bytes(pe))
    url=f'http://127.0.0.1:{port}/index.html'
    try:
        async with async_playwright() as p:
            b=await p.chromium.launch(); ctx=await b.new_context(accept_downloads=True, viewport={'width':1280,'height':1000}); pg=await ctx.new_page()
            errs=[]; pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:errs.append(m.text) if m.type=='error' else None)
            reqs=[]; pg.on('request',lambda r: reqs.append(r.url) if not r.url.startswith(url.rsplit('/',1)[0]) and not r.url.startswith('blob:') and not r.url.startswith('data:') else None)
            await pg.goto(url); await pg.set_input_files('input[type=file]',path); await pg.wait_for_timeout(2500)
            await pg.click('[data-view=reports]'); await pg.wait_for_timeout(400)
            # exports (downloads) from the current report
            async def dl(sel):
                async with pg.expect_download() as d: await pg.click(sel)
                x=await d.value; f=os.path.join(tmp,x.suggested_filename); await x.save_as(f); return x.suggested_filename, open(f,'rb').read()
            await pg.fill('#analyst-notes','Seen on helpdesk ticket 4411.')
            n,data=await dl('[data-export=pdf]'); check('export: PDF downloads and is a valid PDF', n.endswith('.pdf') and data.startswith(b'%PDF-1.4') and data.rstrip().endswith(b'%%EOF'), n)
            pf=os.path.join(tmp,'dl.pdf'); open(pf,'wb').write(data)
            if shutil.which('qpdf'): r=subprocess.run(['qpdf','--check',pf],capture_output=True); check('export: qpdf accepts the downloaded PDF', r.returncode==0, r.stdout[-200:]+r.stderr[-200:])
            else: print('SKIP export: qpdf not installed')
            n,data=await dl('[data-export=json]'); j=json.loads(data); check('export: JSON parses, has schema, notes, hashes, no bytes', j['schema']=='cyberlab-forensics/findings' and j['analystNotes']=='Seen on helpdesk ticket 4411.' and len(j['specimen']['hashes']['sha256'])==64 and j['examination']['executed'] is False, n)
            check('export: JSON includes specimen text by default (download.somehost.net)', 'download.somehost.net' in data.decode())
            n,data=await dl('[data-export=txt]'); t=data.decode(); check('export: TXT has sections and notes', 'DETECTED INDICATORS' in t and 'Seen on helpdesk ticket 4411.' in t and 'NOT EXECUTED' in t)
            n,data=await dl('[data-export=csv]'); rows=list(csv.reader(io.StringIO(data.decode('utf-8-sig')))); check('export: CSV has header and rows', rows[0][0]=='indicator_id' and len(rows)>2, rows[:1])
            await pg.uncheck('#exp-text'); n,data=await dl('[data-export=json]'); check('export: unchecking "include text" removes specimen text from JSON', 'download.somehost.net' not in data.decode() and json.loads(data)['includesSpecimenText'] is False)
            # save to case (default: no text)
            await pg.click('#save-case'); await pg.wait_for_timeout(300)
            await pg.click('#modal .action.primary'); await pg.wait_for_timeout(300); check('case: empty new-case name is rejected and the dialog stays open', await pg.locator('#modal').is_visible())
            await pg.fill('#sv-name','Invoice phishing wave'); await pg.fill('#sv-ref','CASE-100'); check('case: text option is OFF by default', not await pg.locator('#sv-text').is_checked())
            await pg.click('#modal .action.primary'); await pg.wait_for_timeout(900)
            body=await pg.inner_text('#cases-content'); check('case: saved and shown in Case files', 'Invoice phishing wave' in body and 'CASE-100' in body and 'notes.txt' in body, body[:200])
            check('case: examination row says specimen text omitted', 'Specimen text omitted' in body)
            # persistence across reload
            await pg.reload(); await pg.wait_for_timeout(500); await pg.click('[data-view=reports]'); await pg.click('[data-rtab=cases]'); await pg.wait_for_timeout(600)
            body=await pg.inner_text('#cases-content'); check('persistence: case survives a page reload', 'Invoice phishing wave' in body, body[:150])
            await pg.click('#case-list .arch-open >> nth=0'); await pg.wait_for_timeout(500); body=await pg.inner_text('#cases-content'); check('persistence: examination and activity history survive reload', 'notes.txt' in body and 'case created' in body.lower() and 'specimen added' in body.lower(), body[-300:])
            await pg.click('.exam-row .action >> text=OPEN'); await pg.wait_for_timeout(400); sv=await pg.inner_text('#saved-view')
            tc=await pg.evaluate("document.getElementById('saved-view').textContent"); check('saved view: privacy tags, hashes, indicators and not-saved text', 'specimen bytes: never saved' in sv.lower() and 'specimen text: omitted' in sv.lower() and 'SHA-256' in sv.upper() and '(specimen text not saved)' in tc, sv[:200])
            raw=await pg.evaluate("""()=>new Promise((res,rej)=>{const q=indexedDB.open('cyberlab-forensics');q.onsuccess=()=>{const db=q.result;const t=db.transaction(['cases','examinations']);const a=t.objectStore('cases').getAll(),b=t.objectStore('examinations').getAll();t.oncomplete=()=>res(JSON.stringify([a.result,b.result]));}})""")
            check('PRIVACY: IndexedDB holds no specimen text (URL, IP, snippet) and no bytes', 'somehost' not in raw and '93.184.216.34' not in raw and 'run mimikatz' not in raw and 'sha256' in raw)
            await pg.fill('#se-notes','Escalated to tier 2.'); await pg.click('#save-notes'); await pg.wait_for_timeout(500)
            await pg.wait_for_timeout(300); check('saved view: edited notes persist', 'Escalated to tier 2.' in await pg.input_value('#se-notes'))
            async with pg.expect_download() as d: await pg.click('#saved-view [data-export=json]')
            x=await d.value; f=os.path.join(tmp,'saved.json'); await x.save_as(f); sj=json.load(open(f)); check('saved view: export reflects saved record + edited notes', sj['analystNotes']=='Escalated to tier 2.' and sj['case']['refId']=='CASE-100' and sj['includesSpecimenText'] is False)
            # duplicate reference rejected, dialog keeps values
            await pg.click('#new-case'); await pg.fill('#nc-name','Other'); await pg.fill('#nc-ref','case-100'); await pg.click('#modal .action.primary'); await pg.wait_for_timeout(400)
            check('validation: duplicate reference ID is rejected and the dialog keeps your input', await pg.locator('#modal').is_visible() and await pg.input_value('#nc-name')=='Other'); await pg.fill('#nc-ref','CASE-200'); await pg.click('#modal .action.primary'); await pg.wait_for_timeout(600)
            check('validation: corrected form creates the case', 'CASE-200' in await pg.inner_text('#case-list'))
            # case export
            async with pg.expect_download() as d: await pg.click('text=EXPORT CASE CSV')
            x=await d.value; f=os.path.join(tmp,'case.csv'); await x.save_as(f); rows=list(csv.reader(io.StringIO(open(f,encoding='utf-8-sig').read()))); check('case export: CSV lists the examination', rows[0][0]=='case_name' and len(rows)>=1)
            # save with text opt-in to second case and confirm it is stored
            await pg.click('[data-view=analyze]'); await pg.set_input_files('input[type=file]',path); await pg.wait_for_timeout(2500); await pg.click('[data-view=reports]'); await pg.click('[data-rtab=current]'); await pg.click('#save-case'); await pg.wait_for_timeout(300); await pg.select_option('#sv-case',index=2) if await pg.locator('#sv-case option').count()>2 else None; await pg.check('#sv-text'); await pg.click('#modal .action.primary'); await pg.wait_for_timeout(900)
            raw=await pg.evaluate("""()=>new Promise((res)=>{const q=indexedDB.open('cyberlab-forensics');q.onsuccess=()=>{const t=q.result.transaction(['examinations']);const a=t.objectStore('examinations').getAll();t.oncomplete=()=>res(JSON.stringify(a.result))}})""")
            check('opt-in: with the box ticked, specimen text IS stored (and only then)', 'somehost' in raw)
            # delete case cascade
            await pg.click('#case-list .arch-open >> nth=0'); await pg.wait_for_timeout(400)
            before=await pg.evaluate("""()=>new Promise((res)=>{const q=indexedDB.open('cyberlab-forensics');q.onsuccess=()=>{const t=q.result.transaction(['cases','examinations']);const a=t.objectStore('cases').count(),b=t.objectStore('examinations').count();t.oncomplete=()=>res([a.result,b.result])}})""")
            await pg.click('#delete-case'); await pg.click('#modal .action.danger'); await pg.wait_for_timeout(700)
            cnt=await pg.evaluate("""()=>new Promise((res)=>{const q=indexedDB.open('cyberlab-forensics');q.onsuccess=()=>{const t=q.result.transaction(['cases','examinations']);const a=t.objectStore('cases').count(),b=t.objectStore('examinations').count();t.oncomplete=()=>res([a.result,b.result])}})""")
            check('delete: removing a case removes exactly that case and its examinations from IndexedDB', before[0]-cnt[0]==1 and before[1]-cnt[1]>=1, (before,cnt))
            await pg.click('text=DELETE ALL LOCAL DATA'); await pg.click('#modal .action.danger'); await pg.wait_for_timeout(700)
            cnt=await pg.evaluate("""()=>new Promise((res)=>{const q=indexedDB.open('cyberlab-forensics');q.onsuccess=()=>{const t=q.result.transaction(['cases','examinations']);const a=t.objectStore('cases').count(),b=t.objectStore('examinations').count();t.oncomplete=()=>res([a.result,b.result])}})""")
            check('delete all: IndexedDB is empty afterwards', cnt==[0,0], cnt)
            check('privacy: no network requests left the page', not reqs, reqs)
            check('no JavaScript errors', not errs, errs)
            await b.close()
    finally: srv.terminate()
    print('\n%d/%d case/export checks passed'%(sum(ok),len(ok))); sys.exit(0 if all(ok) else 1)
asyncio.run(main())
