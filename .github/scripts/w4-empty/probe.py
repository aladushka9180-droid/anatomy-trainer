import time,urllib.request
class Refuse(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a):raise RuntimeError('REDIRECT')
def local():return urllib.request.build_opener(urllib.request.ProxyHandler({}),Refuse())
import json,os,urllib.parse,hashlib
from pathlib import Path
from decimal import Decimal
def verify(test):
    if not test:raise RuntimeError('PROBE')
def probe(root):
    jwt = os.environ["LOCAL_STORAGE_JWT"]
    headers = {"Authorization": f"Bearer {jwt}"}
    opener = local()
    origin = "http://127.0.0.1:5000"
    for attempt in range(40):
        try:
            with opener.open(origin + "/status", timeout=2) as result:
                verify(result.status == 200)
            break
        except (OSError, ValueError):
            if attempt == 39:
                raise
            time.sleep(1)
    rows = json.loads((root / "probes.json").read_bytes(),parse_float=Decimal)
    verify(len(rows) == 6)
    for row in rows:
        path = urllib.parse.quote(row["bucket"] + "/" + row["name"], safe="/")
        query = urllib.parse.urlencode({"versionId": row["version"]})
        request = urllib.request.Request(origin + "/object/" + path + "?" + query, headers=headers)
        with opener.open(request, timeout=5) as response:
            body = response.read(8 * 1024**2 + 1)
            verify(response.status == 200 and hashlib.sha256(body).hexdigest() == row["sha256"])



probe(Path('/restore'))
