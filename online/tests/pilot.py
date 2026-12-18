"""Optional 11-exhibit integration test. Reads only local previews, never the identity or vote database."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import sys

from browser import ROOT, service
from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(ROOT))
import prepare


def run():
    web = ROOT.parent/'web'
    reports = json.loads((web/'validation.json').read_text())['reports']
    assert len(reports) == 11
    with TemporaryDirectory(prefix='bench-pilot-') as tmp, service(Path(tmp)/'test') as origins, sync_playwright() as pw:
        origin, display = origins
        admin = pw.request.new_context(extra_http_headers={'Origin':origin,'X-DesignBench':'1'})
        key = (Path(tmp)/'test/online-owner.key').read_text().strip()
        assert admin.post(origin+'/api/admin/login',data={'key':key}).ok
        path = origin+'/api/admin/events'
        path += '/'+admin.post(path,data={'title':'本机回归测试'}).json()['id']
        ids = []
        for i, r in enumerate(reports,1):
            site = web/'exhibits'/r['id']
            assert site.resolve().parent == web/'exhibits'
            files = {}
            for p in site.rglob('*'):
                assert not p.is_symlink()
                if p.is_file():
                    files[p.relative_to(site).as_posix()] = p.read_bytes()
            layouts = [{k:c[k] for k in ('width','height','chapters','viewport')}
                       for c in r['checks'] if c['viewport'] in ([1280,800],[390,844])]
            layouts.sort(key=lambda c:-c['width'])
            package = Path(tmp)/f'preview-{i}.zip'
            prepare.pack(files,layouts,'jpg',package)
            response = admin.post(path+'/entries', multipart={
                'file':{'name':'entry.zip','mimeType':'application/zip','buffer':package.read_bytes()},
                'name':f'测试 {i}', 'parts':'[0,0,0,0]'})
            assert response.ok, (i, response.status, response.json().get('error'))
            entry = response.json()['id']
            ids.append(entry)
            assert admin.post(path+'/review',data={'id':entry, 'status':'approved'}).ok
        assert admin.post(path+'/phase',data={'phase':'open'}).ok
        browser = pw.chromium.launch()
        try:
            page = browser.new_page(viewport={'width':1440,'height':960})
            page.set_default_timeout(7000)
            failures = []
            page.on('pageerror', lambda e:failures.append(e.name))
            page.on('response',lambda r:failures.append(r.status) if r.status>=400 else None)
            for i, entry in enumerate(ids,1):
                page.goto(origin+'/#deep/'+entry)
                frame = page.frame_locator('iframe')
                frame.locator('[data-chapter]').first.wait_for(state='attached')
                assert page.locator('iframe').get_attribute('src').startswith(display+'/exhibits/')
                for device,width in [('desktop',1280),('mobile',390)]:
                    if device=='mobile':
                        page.locator('[data-action=mobile]').click()
                    page.locator('[data-action=long]').click()
                    expect(page.locator('.long-info')).to_contain_text(str(width)+' ×')
                    page.locator('.long-map').click()
                    page.locator('.long-paper').click()
                    expect(page.locator('iframe')).to_be_visible()
                    frame.locator('[data-chapter]').first.wait_for(state='attached')
                assert not failures, (i, failures)
            print('Local pilot: all 11 exhibits opened in both modes with separate origins')
        finally:
            browser.close()


if __name__ == '__main__':
    run()
