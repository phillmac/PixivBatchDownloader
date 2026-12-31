"""Offline acceptance of the packaged extension, real IndexedDB and a cold restart."""
import collections
import json
import os
from pathlib import Path
import tempfile
from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[2] / "dist"
URL = "https://www.pixiv.net/en/"
SEED = """async options => {
  const db = await new Promise((ok,fail)=>{
    const r = indexedDB.open('PBD',4)
    r.onupgradeneeded=()=>r.transaction.abort()
    r.onsuccess=()=>ok(r.result)
    r.onerror=()=>fail(r.error)
  })
  const id=Date.now(), url=location.href, date=new Date()
  const count=options?.count ?? 8, start=options?.start ?? 100
  const data=Array.from({length:count},(_,i)=>start+i).map(n=>({
    id:n+'_p0',idNum:n,index:0,pageCount:1,ext:'jpg',type:0,userId:'1',user:'fixture',
    aiType:0,tags:[],tagsWithTransl:[],tagsTranslOnly:[],title:'fixture',description:'',
    likeCount:0,viewCount:0,commentCount:0,isOriginal:true,fullWidth:500,fullHeight:500,bmk:0,bookmarked:false,date:date.toISOString(),
    uploadDate:date.toISOString(),xRestrict:0,rank:null,ugoiraInfo:null,
    original:'https://i.pximg.net/img-original/img/2026/01/01/00/00/00/'+n+'_p0.jpg'
  }))
  const tx=db.transaction(['taskMeta','taskStates','taskData'],'readwrite')
  tx.objectStore('taskMeta').put({id,url,URLWhenCrawlStart:url,part:1,date,
    stateSummary:{total:count,completed:2,pending:count-2,inProgress:0}})
  tx.objectStore('taskStates').put({id,states:data.map((_,i)=>i===0||i===2?1:-1)})
  tx.objectStore('taskData').put({id:Number(id+'0'),data})
  await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=()=>fail(tx.error)})
  db.close()
  return id
}"""


def main():
    attempts = collections.Counter()
    guest = False
    throttle = False

    def route(r):
        url = r.request.url
        if url == URL:
            if guest:
                head = '<script id="gtag-script">window.testPage={"login":"no","user_id":""}</script>'
                body = '<a href="/login.php">Login</a>'
            else:
                head = ''
                body = '<span id="qualtrics_user-id">1234567</span>'
            r.fulfill(status=200, content_type="text/html", body=(
                '<html lang="en"><head><title>Fixture</title>'+head+'</head>'
                '<body>'+body+'<div id="root"></div></body></html>'))
        elif url.startswith("https://i.pximg.net/img-original/img/"):
            name = url.rsplit("/", 1)[1]
            attempts[name] += 1
            if throttle:
                r.fulfill(status=429, headers={"access-control-allow-origin": "*",
                          "access-control-expose-headers": "Retry-After", "Retry-After": "7200"}, body="busy")
            elif "/img/2025/" in url:
                r.fulfill(status=200, content_type="image/jpeg",
                          headers={"access-control-allow-origin": "*"}, body=b"offline-test-file")
            else:
                r.fulfill(status=404, headers={"access-control-allow-origin": "*"}, body="missing")
        elif r.request.resource_type in ("script", "stylesheet", "image", "font"):
            r.fulfill(status=200, content_type="application/javascript", body="void 0")
        elif url.startswith("https://www.pixiv.net/ajax/"):
            r.fulfill(status=200, content_type="application/json", body='{"error":true,"body":{}}')
        elif r.request.resource_type == "worker":
            r.fulfill(status=200, content_type="application/javascript", body="void 0")
        else:
            r.fulfill(status=204, body="")

    with tempfile.TemporaryDirectory() as profile, sync_playwright() as pw:
        downloads = Path(profile) / "downloads"
        downloads.mkdir()
        prefs = Path(profile) / "Default/Preferences"
        prefs.parent.mkdir()
        prefs.write_text(json.dumps({"download":{"default_directory":str(downloads),"prompt_for_download":False}}))
        for turn in range(2):
            ctx = pw.chromium.launch_persistent_context(
                profile, executable_path=os.getenv("PPBD_TEST_CHROME"), channel="chromium",
                headless=True, downloads_path=str(Path(profile) / "downloads"), args=[f"--disable-extensions-except={DIST}", f"--load-extension={DIST}",
                    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost", "--disable-background-networking"])
            try:
                ctx.route("**/*", route)
                worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
                if not turn:
                    worker.evaluate("""async()=>chrome.storage.local.set({xzSetting:{
                      downloadThread:6,downloadIntervalSwitch:false,autoStartDownload:false,
                      autoStartDownloadForQuickDownload:false,downloadUgoiraFirst:false,
                      imageSize:'original',deduplication:false,setFileDownloadOrder:false}})""")
                page = ctx.pages[0]
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)[:160]))
                cdp = ctx.new_cdp_session(page)
                cdp.send("Browser.setDownloadBehavior", {"behavior":"default"})
                contexts = []
                cdp.on("Runtime.executionContextCreated", lambda e: contexts.append(e["context"]))
                cdp.send("Runtime.enable")
                page.goto(URL)
                if not turn:
                    page.wait_for_function("async()=> (await indexedDB.databases()).some(x=>x.name==='PBD')",timeout=10000)
                    task = page.evaluate(SEED)
                    contexts.clear()
                    page.reload()
                page.wait_for_timeout(1500)
                isolated = next(c["id"] for c in reversed(contexts) if c["origin"].startswith("chrome-extension://"))

                def evaluate(expr):
                    result = cdp.send("Runtime.evaluate", dict(expression=expr, contextId=isolated,
                                                             awaitPromise=True, returnByValue=True))
                    assert "exceptionDetails" not in result, str(result)[:550]
                    return result["result"].get("value")

                def checkpoint(polls=50):
                    for _ in range(polls):
                        cp = evaluate("__PBD_AUTOMATION_BATCH_CHECKPOINT__()")
                        if cp:
                            return cp
                        page.wait_for_timeout(200)
                    raise AssertionError(str(evaluate("__PBD_AUTOMATION_STATUS__()"))[:950])

                cp = checkpoint()
                print("restore", turn, cp["bits"], cp["reason"])
                assert cp["taskId"] == task and cp["bits"] == ("10100000" if not turn else "11111000")
                if turn:
                    assert cp["digest"] == drained["digest"] and cp["queueIdentity"] != drained["queueIdentity"]
                    asset = dict(account="1234567", id="101_p0", url="https://i.pximg.net/img-original/img/2026/01/01/00/00/00/101_p0.jpg")
                    for change, expected in (({}, True), ({"account":"7654321"},False),
                                             ({"url":asset["url"].replace("/2026/","/2025/")},False)):
                        msg = {"msg":"ppbd_check_404", "asset":dict(asset, **change)}
                        assert evaluate("chrome.runtime.sendMessage("+json.dumps(msg)+")") is expected
                req = dict(command="download.batch", token=cp["token"], url=URL,
                           batch=dict(taskId=task, queueIdentity=cp["queueIdentity"], completed=cp["completed"], limit=3))
                invoke = "__PBD_AUTOMATION_COMMAND__(" + json.dumps(req) + ")"
                assert evaluate(invoke)["outcome"] == "accepted"
                assert evaluate(invoke)["outcome"] == "refused"
                if not turn:
                    drained = checkpoint()
                    assert drained["bits"] == "11111000" and drained["reason"] == "batch-checkpoint"
                    assert attempts == {f"{n}_p0.jpg": 2 for n in (101,103,104)}, attempts
                else:
                    for _ in range(80):
                        s = evaluate("__PBD_AUTOMATION_STATUS__()")
                        if s["phase"]=="IDLE" and not s["durable"] and s["lifecycle"]["downloadCompleted"]:
                            break
                        page.wait_for_timeout(200)
                    assert s["phase"]=="IDLE" and s["durable"] is None and s["controller"]["taskCount"]==0, str(s)[:950]
                    assert attempts == {f"{n}_p0.jpg": 2 for n in (101,103,104,105,106,107)}, attempts
                    attempts.clear()
                    contexts.clear()
                    new_task = page.evaluate(SEED.replace("/img/2026/", "/img/'+(n===101?'2025':'2026')+'/"))
                    page.reload()
                    page.wait_for_timeout(1500)
                    isolated = next(c["id"] for c in reversed(contexts) if c["origin"].startswith("chrome-extension://"))
                    cp = checkpoint()
                    assert cp["taskId"] == new_task and new_task != task
                    req.update(token=cp["token"])
                    req["batch"].update(taskId=new_task, queueIdentity=cp["queueIdentity"], completed=2, limit=6)
                    result = evaluate("__PBD_AUTOMATION_COMMAND__("+json.dumps(req)+")")
                    assert result["outcome"] == "accepted"
                    for _ in range(80):
                        s = evaluate("__PBD_AUTOMATION_STATUS__()")
                        if s["phase"]=="IDLE" and not s["durable"] and s["lifecycle"]["downloadCompleted"]:
                            break
                        page.wait_for_timeout(200)
                    assert s["phase"]=="IDLE" and not s["durable"] and s["lifecycle"]["downloadCompleted"]
                    assert attempts == {"101_p0.jpg": 1}, attempts
                    saved = worker.evaluate("async()=> (await chrome.downloads.search({})).map(x=>[x.filename,x.state,x.fileSize])")
                    assert len(saved) == 1 and saved[0][1:] == ["complete", 17], saved
                    path = Path(saved[0][0])
                    assert path.is_relative_to(downloads) and path.name.startswith("101_p0"), saved
                    assert path.read_bytes() == b"offline-test-file"
                    records = page.evaluate("""async()=>{
                      const db=await new Promise((ok,fail)=>{
                        const r=indexedDB.open('DLRecord')
                        r.onsuccess=()=>ok(r.result)
                        r.onerror=()=>fail(r.error)
                      })
                      try {
                        return await new Promise((ok,fail)=>{
                          const r=db.transaction('record1').objectStore('record1').getAll()
                          r.onsuccess=()=>ok(r.result)
                          r.onerror=()=>fail(r.error)
                        })
                      } finally { db.close() }
                    }""")
                    assert [(r["id"],r["d"]) for r in records] == [("101_p0","2025/01/01/00/00/00")], records
                    # An expired record must be a miss, even before lazy removal.
                    worker.evaluate("""async asset=>{
                      const db=await new Promise((ok,fail)=>{
                        const r=indexedDB.open('PPBDMissingAssets')
                        r.onsuccess=()=>ok(r.result)
                        r.onerror=()=>fail(r.error)
                      })
                      const tx=db.transaction('missing','readwrite')
                      const expires=Date.now()-1
                      tx.objectStore('missing').put(
                        {status:404,expires,seen:expires-30*86400000}, [asset.account,asset.id,asset.url])
                      await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=()=>fail(tx.error)})
                      db.close()
                    }""", asset)
                    msg = {"msg":"ppbd_check_404","asset":asset}
                    assert evaluate("chrome.runtime.sendMessage("+json.dumps(msg)+")") is False
                    print("PASS: sparse queue, cold restart, cached replay, successful saved version, history and expiry")
                    # Drive a burst of cached skips through the real worker and DOM.
                    attempts.clear()
                    contexts.clear()
                    guest = True
                    task = page.evaluate(SEED, {"count":2204,"start":10000})
                    page.reload()
                    page.wait_for_timeout(1500)
                    isolated = next(c["id"] for c in reversed(contexts) if c["origin"].startswith("chrome-extension://"))
                    cp = checkpoint()
                    assert cp["taskId"] == task and cp["completed"] == 2 and cp["total"] == 2204
                    worker.evaluate("""async()=>{
                      const db=await new Promise((ok,fail)=>{
                        const r=indexedDB.open('PPBDMissingAssets')
                        r.onsuccess=()=>ok(r.result)
                        r.onerror=()=>fail(r.error)
                      })
                      const tx=db.transaction('missing','readwrite')
                      const store=tx.objectStore('missing'),seen=Date.now()
                      const prefix='https://i.pximg.net/img-original/img/2026/01/01/00/00/00/'
                      for(let n=10000;n<12204;n++) {
                        const id=n+'_p0'
                        store.put({status:404,seen,expires:seen+30*86400000},['signed-out',id,prefix+id+'.jpg'])
                      }
                      await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=()=>fail(tx.error)})
                      db.close()
                    }""")
                    req.update(token=cp["token"])
                    req["batch"].update(taskId=task, queueIdentity=cp["queueIdentity"], completed=2, limit=2200)
                    assert evaluate("__PBD_AUTOMATION_COMMAND__("+json.dumps(req)+")")["outcome"] == "accepted"
                    end = checkpoint(480)
                    assert end["completed"] == 2202 and end["bits"] == "1"*2202+"00"
                    assert not attempts, attempts
                    stats = evaluate("""(async()=>{
                      const s=await __PBD_AUTOMATION_STATUS__(),d=await __PBD_AUTOMATION_DOWNLOAD_DIAGNOSTICS__()
                      return [s.controller.taskCount,Object.keys(d.controller.taskList).length,
                              document.querySelectorAll('#logArea .logWrapFlag').length,
                              document.querySelectorAll('#logArea .logContent > span').length]
                    })()""")
                    assert stats[:3] == [0,0,1] and 1 <= stats[3] <= 20, stats
                    print("PASS: 2200 guest cache hits, zero requests or retained tasks, log rows", stats[3])
                    # Signing in preserves progress but breaks cross-account admission.
                    guest = False
                    contexts.clear()
                    page.reload()
                    page.wait_for_timeout(1500)
                    isolated = next(c["id"] for c in reversed(contexts) if c["origin"].startswith("chrome-extension://"))
                    signed = checkpoint()
                    assert signed["bits"] == end["bits"] and signed["taskId"] == end["taskId"]
                    assert signed["digest"] != end["digest"]
                    req.update(token=signed["token"])
                    req["batch"].update(queueIdentity=signed["queueIdentity"], completed=2202, limit=1)
                    assert evaluate("__PBD_AUTOMATION_COMMAND__("+json.dumps(req)+")")["outcome"] == "accepted"
                    assert checkpoint()["completed"] == 2203
                    assert attempts == {"12202_p0.jpg": 2}, attempts
                    print("PASS: signed-out misses cannot suppress a signed-in download")
                    # Only one pending item remains. A rate signal must leave it pending.
                    before = checkpoint()
                    throttle = True
                    attempts.clear()
                    req.update(token=before["token"])
                    req["batch"].update(queueIdentity=before["queueIdentity"], completed=2203, limit=1)
                    async_command = "__PBD_AUTOMATION_COMMAND__("+json.dumps(req)+")"
                    assert evaluate(async_command)["outcome"] == "accepted"
                    for _ in range(50):
                        paused = evaluate("__PBD_AUTOMATION_STATUS__()")
                        if paused["phase"] == "PAUSED_RESUMABLE":
                            break
                        page.wait_for_timeout(200)
                    assert paused["phase"] == "PAUSED_RESUMABLE"
                    assert paused["controller"]["pauseReason"] == "rate-limited"
                    assert paused["controller"]["remainingDownload"] == 1
                    # A mid-batch pause cannot authorize an automatic restart.
                    assert evaluate("__PBD_AUTOMATION_BATCH_CHECKPOINT__()") is None
                    assert sum(attempts.values()) == 1
                    wait = worker.evaluate("async()=> (await chrome.storage.local.get('ppbdMediaCooldown')).ppbdMediaCooldown.until-Date.now()")
                    assert 7100000 < wait <= 7200000
                    stats = evaluate("(async()=> (await __PBD_AUTOMATION_DOWNLOAD_DIAGNOSTICS__()).assetRequests['1440m'])()")
                    assert stats["limited"] == 1 and stats["repeatMissing"] == 1
                    contexts.clear()
                    page.reload()
                    page.wait_for_timeout(1500)
                    isolated = next(c["id"] for c in reversed(contexts) if c["origin"].startswith("chrome-extension://"))
                    restored = checkpoint()
                    assert restored["bits"] == before["bits"] and restored["digest"] == before["digest"]
                    assert restored["taskId"] == before["taskId"] and sum(attempts.values()) == 1
                    print("PASS: rate signal preserves pending work and honours Retry-After")
                assert not errors, errors
            finally:
                ctx.close()


if __name__ == "__main__":
    main()
