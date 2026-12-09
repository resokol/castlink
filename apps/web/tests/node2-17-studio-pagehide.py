"""Production standalone + real browser pagehide; local fixture only."""
import time, json
from playwright.sync_api import sync_playwright
base="http://127.0.0.1:3017"
room="PAGEHIDE_QA_"+str(int(time.time()*1000))
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path="/usr/bin/chromium",headless=True,args=["--no-sandbox","--disable-dev-shm-usage","--no-proxy-server"])
    context=browser.new_context()
    request=context.request
    headers={"Origin":base}
    def post(path,data):
        response=request.post(base+path,data=data,headers=headers)
        assert response.ok, f"{path}: HTTP {response.status}"
        return response.json()
    post("/api/auth",{"kind":"studio","password":"test-studio-password"})
    post("/api/rooms",{"action":"create","name":room})
    try:
        page=context.new_page()
        page.goto(base+"/studio?room="+room+"&studioId=studio-default")
        page.locator("button.ops-primary").click(timeout=15000)
        # after loading room list the primary action is the join form
        page.locator("form button.ops-primary").click(timeout=15000)
        deadline=time.monotonic()+15
        while time.monotonic()<deadline:
            if page.evaluate("() => typeof window.__castlinkReleaseStudioControl === 'function'"):break
            time.sleep(.1)
        else:raise AssertionError("studio lease hook missing")
        check=base+"/api/studio-control?room="+room+"&studioId=studio-default&clientId=qa-pagehide-reader"
        deadline=time.monotonic()+10
        while time.monotonic()<deadline:
            response=request.get(check).json()
            if response.get("primaryOnline"):break
            time.sleep(.1)
        else:raise AssertionError("real browser did not acquire studio lease")
        old_epoch=response["epoch"]
        started=time.monotonic()
        # Normal cross-document navigation invokes pagehide/keepalive.
        page.goto(base+"/api/version")
        while time.monotonic()-started<5:
            response=request.get(check).json()
            if not response.get("primaryOnline"):break
            time.sleep(.1)
        else:raise AssertionError("pagehide release not observed")
        took=round((time.monotonic()-started)*1000)
        next_control=post("/api/studio-control",{"action":"join","room":room,"clientId":"qa-pagehide-new"})
        assert next_control["role"]=="primary" and next_control["epoch"]>old_epoch
        print(json.dumps({"realBrowserPagehideReleaseMs":took,"replacementPrimary":True}))
    finally:
        post("/api/rooms",{"action":"delete","name":room})
        browser.close()
