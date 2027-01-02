"""UI1228: exact static URLs, including Navigation, Clients, Rules and Team consumers."""
import subprocess,sys,json,hashlib,urllib.request,concurrent.futures,re,posixpath
from pathlib import Path
root=Path(__file__).parent
repo=Path.cwd()
version=1228
base='d983c7013fdcfb1e2c61b11f88a68e9ae51b854a'
public='https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/'
def git(*args):
 return subprocess.check_output(['git','--no-optional-locks',*args],cwd=repo,timeout=25)
assert len(sys.argv) in (3,4)
prepare=len(sys.argv)==4
if prepare: assert sys.argv[3]=='--prepare'
head,tree=sys.argv[1:3]
assert re.fullmatch('[a-f0-9]{40}',head) and re.fullmatch('[a-f0-9]{40}',tree)
assert git('rev-parse','--verify',head+'^{commit}').decode().strip()==head
assert git('rev-parse',head+'^{tree}').decode().strip()==tree
import threading,atexit
files=set(git('ls-tree','-r','--name-only','-z',head,'--','minuta-online-booking/').split(b'\0'))
lock=threading.Lock()
batch=subprocess.Popen(['git','--no-optional-locks','cat-file','--batch'],cwd=repo,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
def close_batch():
 batch.stdin.close()
 assert batch.wait(timeout=10)==0
atexit.register(close_batch)
def blob(name):
 path=('minuta-online-booking/'+name).encode()
 assert path in files and b'\n' not in path
 with lock:
  batch.stdin.write(head.encode()+b':'+path+b'\n')
  batch.stdin.flush()
  oid,kind,size=batch.stdout.readline().strip().split()
  assert kind==b'blob'
  b=batch.stdout.read(int(size))
  assert len(b)==int(size) and batch.stdout.read(1)==b'\n'
  return b
assert ('const CACHE = `${CACHE_PREFIX}v'+str(version)+'`;').encode() in blob('sw.js')
allowed=re.compile(r'^[a-zA-Z0-9_./-]+\.(?:html|css|js|mjs|json|svg|webmanifest|png|webp|jpg|jpeg|ico|woff2?|ttf)(?:\?v=[A-Za-z0-9._-]+)?$')
keys={};urls={}
def admit(key):
 name=key.split('?')[0]
 if (not allowed.fullmatch(key) and not re.fullmatch(r'certificate-fonts/[a-z-]+-LICENSE\.txt', key)) or '..' in name or name.startswith('/') or name=='config.js':return
 if ('minuta-online-booking/'+name).encode() not in files:return
 urls[key]=name
 if name not in keys or key.endswith('?v='+str(version)):keys[name]=key
def page(name):
 for key in re.findall(r'(?:src|href)="([^"#]+)',blob(name).decode()):
  if key.startswith(('/', '#')) or ':' in key:continue
  admit(posixpath.normpath(posixpath.join(posixpath.dirname(name),key)))
for key in re.findall(r"'\./([^']+)'",blob('sw.js').decode()):admit(key)
for name in ['provider.html','booking.html','messages.html','support.html','my-bookings.html','index.html','help/index.html','help/article.html','help/category.html']:
 admit(name);page(name)
admit('sw.js?v='+str(version))
assert b"'./provider-bg-worker.js?v='+version" in blob('sw.js')
admit('provider-bg-worker.js?v='+str(version))
for key in ['legal-ux.css?v=811','free-slots-short-link.js?v=936','privacy.html','terms.html','vendor/xlsx-0.20.3.full.min.js','provider-midnight-navy-velvet-v1.webp']:
 admit(key)
for name in ['help/help-data.js','contextual-help.js','settings-smart-search.js','provider-telegram-access.js']:
 assert ("loadProviderFeatureScript('"+name+"')").encode() in blob('provider.js')
 admit(name+'?v='+str(version))
for width in [390,760,1440]:admit('help/images/native-local/service-studio-'+str(width)+'.webp')
# Exact images observed in the retained Help receipts; no new content.
help_images=["help/images/native-client/client-contact-form-rose-20261007-1440.webp","help/images/native-client/client-contact-form-rose-20261007-390.webp","help/images/native-client/client-contact-form-rose-20261007-760.webp","help/images/native-client/client-service-picker-rose-20261007-1440.webp","help/images/native-client/client-service-picker-rose-20261007-390.webp","help/images/native-client/client-service-picker-rose-20261007-760.webp","help/images/native-client/guide-live-1440.webp","help/images/native-client/guide-live-390.webp","help/images/native-client/guide-live-760.webp","help/images/native-client/guide-my-1440.webp","help/images/native-client/guide-my-390.webp","help/images/native-client/guide-my-760.webp","help/images/native-client/novice-booking-confirmation-1440.webp","help/images/native-client/novice-booking-confirmation-390.webp","help/images/native-client/novice-booking-confirmation-760.webp","help/images/native-local/account-security-settings-1440.webp","help/images/native-local/booking-policy-settings-1440.webp","help/images/native-local/booking-recurring-form-1440.webp","help/images/native-local/booking-recurring-form-390.webp","help/images/native-local/booking-recurring-form-760.webp","help/images/native-local/guide-test-1440.webp","help/images/native-local/guide-test-390.webp","help/images/native-local/guide-test-760.webp","help/images/native-local/guide-tg-1440.webp","help/images/native-local/install-guides-1440.webp","help/images/native-local/mobile-navigation-settings-1440.webp","help/images/native-local/payment-refund-form-1440.webp","help/images/native-local/payment-refund-form-390.webp","help/images/native-local/payment-refund-form-760.webp","help/images/process/first-booking.svg","help/images/process/subscription-plans.svg"]
for name in help_images:
 admit(name)
 assert name in keys,name
fonts=re.findall(r'url\("(certificate-fonts/[a-z-]+\.woff2)"\)', blob('certificate-designer.css').decode())
assert len(set(fonts))==len(fonts)==22
licenses=set()
for name in fonts:
 assert urls.get(name)==name,name
 licenseKey=name.rsplit('-',1)[0]+'-LICENSE.txt'
 licenses.add(licenseKey)
 admit(licenseKey)
 assert urls.get(licenseKey)==licenseKey
assert len(licenses)==11
changed=git('diff','--name-only',base,head).decode().splitlines()
for name in changed:
 if not name.startswith('minuta-online-booking/'):continue
 name=name.removeprefix('minuta-online-booking/')
 if name in ('scripts/build-provider-offline.mjs','scripts/provider-offline.src.js','scripts/provider-bg-auth.src.js','scripts/provider-read-fetch.src.js','scripts/reliability.src.js','scripts/build-provider-bg-auth.mjs'):continue
 if name.startswith(('tests/','help/tools/')) or name.endswith(('-test.mjs','-test.cjs')):continue
 if name not in keys:
  assert name.endswith('.html') and allowed.fullmatch(name) and '..' not in name,name
  admit(name)
 if name.endswith('.html'):page(name)
for name in list(keys):
 if name.endswith(('.css','.js','.html')):
  for texture in re.findall(r'provider-[a-z0-9-]+[.]webp',blob(name).decode()):admit(texture)
for key in ['ui-icons.svg','ui-icons.svg?v=811','help/help-data.js','contextual-help.js']:admit(key)
modules=['provider-bg-auth.js','provider-bg-worker.js','provider-read-fetch.js','waitlist-offer-provider.js','certificate-studio.css','certificate-studio.js','certificate-designer.js','certificate-designer.css','retention-management.js','retention-personal-data.js','retention-personal.js','retention-personal.css','provider-offline.css','provider-offline.js','provider-offline-views.js','reliability.js','organization.js','organization-flow.js','provider-feedback-inbox.js','booking-twelve.js','booking-twelve.css','family-bookings.js','quick-visit.js','quick-visit.css','client-profile-card.js','client-profile-card.css','team-schedule-ui.css','provider.js','messages-core.js','provider-messages-center.js','messages-center.css','client-messages.js','support-console.js','my-bookings.js','booking-policy-management.js','pro-settings-soft.css','provider-schedule-bpp-mobile.css','telegram-account-qr.js','app.js','provider-help-workspace.js','settings-smart-search.js','statistics-audit-provider.js','statistics-branch-scope.js','help/help-data.js','help/help-visuals.js','help/help.js','help/article.js','help/category.js']
for name in modules:
 key=name+'?v='+str(version)
 assert urls.get(key)==name,'Missing final release URL '+key
 keys[name]=key
assert len(keys)>100
class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args):return None
dest=root/'published'
if not prepare:dest.mkdir(exist_ok=True)
def read(item):
 key,name=item;b=blob(name)
 if not prepare:
  url=public+key
  with urllib.request.build_opener(NoRedirect()).open(urllib.request.Request(url,headers={'Cache-Control':'no-cache','Accept-Encoding':'identity'}),timeout=35) as res:
   actual=res.read(len(b)+1)
   assert res.status==200 and res.url==url and actual==b,key
  if keys[name]==key:
   target=dest/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(actual)
 return key,name,{'url':key,'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
with concurrent.futures.ThreadPoolExecutor(4) as pool:verified=list(pool.map(read,urls.items()))
proof={name:meta for key,name,meta in verified if keys[name]==key}
assert set(proof)==set(keys)
aliases={key:name for key,name,_ in verified if keys[name]!=key}
result={'publishedVerified':not prepare,'head':head,'tree':tree,'version':version,'files':proof,'aliases':aliases,'verifiedURLs':len(verified),'scope':'Static public files only; config and API excluded. Browser and working behavior not asserted.'}
(root/('PREPUBLIC.json' if prepare else 'PUBLIC.json')).write_text(json.dumps(result,indent=2),encoding='utf8')
print('Prepared expected URLs:' if prepare else 'Published URLs verified:',len(verified),'files:',len(proof),'aliases:',len(aliases))
