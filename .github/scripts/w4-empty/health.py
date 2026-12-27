import time,urllib.request
class Refuse(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a):raise RuntimeError('REDIRECT')
def local():return urllib.request.build_opener(urllib.request.ProxyHandler({}),Refuse())
opener=local()
for endpoint in ('9999/health','3001/ready'):
    for n in range(40):
        try:
            with opener.open('http://127.0.0.1:'+endpoint,timeout=3) as r:
                if r.status==200:break
        except OSError:pass
        time.sleep(1)
    else:raise RuntimeError('HEALTH')
