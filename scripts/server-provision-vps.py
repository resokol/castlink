"""Fixed root-SSH operations for Easy Setup VPS scopes. Input is never shell code."""
import contextlib,copy,hashlib,http.client,io,json,os,re,secrets,shutil,signal,socket,ssl,stat,subprocess,sys,tarfile,tempfile,time,urllib.request,urllib.parse,uuid
from pathlib import Path

SERVICES=('web','postgres','livekit','caddy')
UUID=re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
PROJECT=re.compile(r'^castlink-easy-[a-f0-9]{32}$')
def event(**value):
 try:print(json.dumps(value),flush=True)
 except (BrokenPipeError,OSError):pass # A lost SSH progress stream must not abort recovery.
def run(arguments,body=None,timeout=1800,output=None,input_file=None):
 env=os.environ.copy()
 for name in ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH']:env.pop(name,None)
 if input_file:
  with Path(input_file).open('rb') as source:result=subprocess.run(arguments,stdin=source,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout,env=env)
 elif output:
  with os.fdopen(os.open(output,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as destination:
   result=subprocess.run(arguments,stdout=destination,stderr=subprocess.PIPE,timeout=timeout,env=env)
 else:result=subprocess.run(arguments,input=body,text=True,capture_output=True,timeout=timeout,env=env)
 if result.returncode: raise ValueError('Remote operation refused')
 return '' if output else result.stdout.decode() if isinstance(result.stdout,bytes) else result.stdout
def docker(*arguments,body=None,timeout=1800,output=None,input_file=None):return run(['docker','--host','unix:///var/run/docker.sock',*arguments],body,timeout,output,input_file)
def compose(folder,*arguments,body=None,timeout=1800,output=None,input_file=None):return docker('compose','--project-directory',str(folder),'-f',str(folder/'compose.json'),*arguments,body=body,timeout=timeout,output=output,input_file=input_file)
def private_file(location,text):
 flags=os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW
 with os.fdopen(os.open(location,flags,0o600),'w') as output:output.write(text)
def validate_compose(value,project):
 if not PROJECT.fullmatch(project) or value.get('name')!=project or set(value)!=set(['name','services','volumes']):raise ValueError('Invalid Easy Setup project')
 expected_services=set(SERVICES)|({'presentation-converter'} if 'presentation-converter' in value['services'] else set())
 expected_volumes={'postgres-data','web-data','caddy-data','caddy-config'}|({'converter-socket'} if 'presentation-converter' in value['services'] else set())|({'converter-work'} if 'presentation-converter' in value['services'] and 'converter-work' in value['volumes'] else set())
 if set(value['services']) not in [expected_services,expected_services|{'turn-tls'}] or set(value['volumes'])!=expected_volumes:raise ValueError('Invalid Easy Setup resources')
 if 'presentation-converter' in value['services'] and value['services']['presentation-converter'].get('init') is not True:raise ValueError('Presentation converter requires init')
 if any(value['volumes'].values()):raise ValueError('External resources refused')
 for name,service in value['services'].items():
  if any(key in service for key in ['extends','networks','container_name','build','privileged']):raise ValueError('Custom service refused')
  if not isinstance(service.get('image'),str):raise ValueError('Image absent')
def scope(project):
 if not PROJECT.fullmatch(project):raise ValueError('Invalid project')
 folder=Path('/opt')/project
 for location in [folder,folder/'compose.json']:
  info=location.lstat()
  if stat.S_ISLNK(info.st_mode) or info.st_uid!=0:raise ValueError('Untrusted project path')
 if not folder.is_dir() or folder.stat().st_mode&0o777!=0o700:raise ValueError('Untrusted project scope')
 value=json.loads((folder/'compose.json').read_text());validate_compose(value,project)
 return folder
def discover():
 installations=[]
 if not Path('/var/run/docker.sock').exists():return installations
 raw=docker('ps','--format','{{json .Labels}}',timeout=30)
 projects=set()
 for line in raw.splitlines():
  labels=dict(part.split('=',1) for part in json.loads(line).split(',') if '=' in part)
  project=labels.get('com.docker.compose.project','')
  if PROJECT.fullmatch(project) and labels.get('com.docker.compose.project.working_dir')=='/opt/'+project:projects.add(project)
 for project in sorted(projects):
  try:
   folder=scope(project)
   identity=json.loads(compose(folder,'exec','-T','web','node','/app/scripts/server-profile-store.mjs',body=json.dumps({'action':'identity'}),timeout=30))
   installation_id=str(uuid.UUID(hex=project[14:]))
   if identity.get('installationId')!=installation_id:continue
   installations.append(identity)
  except (ValueError,OSError,subprocess.SubprocessError):continue
 return installations
def presentation_converter(image):
 return {'image':image,'platform':'linux/amd64','restart':'unless-stopped','command':['python3','/app/scripts/presentation-converter/server.py'],'init':True,'user':'10001:10001','read_only':True,'network_mode':'none','cap_drop':['ALL'],'security_opt':['no-new-privileges:true'],'volumes':['converter-socket:/run/castlink-converter','converter-work:/tmp'],'mem_limit':'2g','pids_limit':128,'cpus':1}
def without_presentation_converter(model):
 value=copy.deepcopy(model);value['services'].pop('presentation-converter',None);value['volumes'].pop('converter-socket',None);value['volumes'].pop('converter-work',None)
 value['services']['web']['volumes']=[mount for mount in value['services']['web']['volumes'] if mount!='converter-socket:/run/castlink-converter:ro']
 return value
def configuration(address,release,installation_id=None,saved_state=None,room_creation_password_hash=None):
 installation_id=installation_id or str(uuid.uuid4());node='srv-'+installation_id.replace('-','')
 if not UUID.fullmatch(installation_id) or not re.fullmatch(r'[a-f0-9]{40}',release.get('commit','')):raise ValueError('Invalid release identity')
 image_names=set(release.get('images',{}))
 if release.get('schemaVersion')!=1 or image_names not in [set(SERVICES),set([*SERVICES,'turntls'])] or release.get('images')!={name:'castlink-easy-'+name+':'+release['commit'] for name in image_names}:raise ValueError('Invalid release images')
 state=saved_state if saved_state is not None else {'schemaVersion':1,'installationId':installation_id,'nodeId':node,'address':address,'publicHttps':True,'databasePhase':'new','completed':False,'target':'remote','serverIp':address,'sshPort':22,'sshLogin':'root'}
 if saved_state is None:
  for name in ['password','livekitSecret','setupToken','session','encryption','nodeSecret']:state[name]=secrets.token_hex(32)
  state['livekitKey']='lk_'+secrets.token_hex(16)
  if room_creation_password_hash is not None:
   if not isinstance(room_creation_password_hash,str) or not re.fullmatch(r'[a-f0-9]{64}',room_creation_password_hash):raise ValueError('Invalid room creation credential configuration')
   state['roomCreationPasswordHash']=room_creation_password_hash
 env={'NODE_ENV':'production','NODE_OPTIONS':'--max-old-space-size=384','CASTLINK_DEPLOYMENT_MODEL':'self-hosted','CASTLINK_STORAGE_BACKEND':'json','DATABASE_URL':'postgresql://castlink:'+state['password']+'@postgres:5432/castlink','LIVEKIT_SERVER_URL':'http://livekit:7880','LIVEKIT_API_KEY':state['livekitKey'],'LIVEKIT_API_SECRET':state['livekitSecret'],'CASTLINK_GUEST_RELAY_ENABLED':'1','CASTLINK_TURN_TRANSPORT':'udp','CASTLINK_SESSION_SECRET':state['session'],'CASTLINK_DATA_ENCRYPTION_KEY':state['encryption'],'CASTLINK_SETUP_TOKEN':state['setupToken'],'STUDIOLINK_DATA_DIR':'/data','STUDIOLINK_INSTALLATION_ID':installation_id,'STUDIOLINK_DEFAULT_STUDIO_ID':'studio-default','CASTLINK_NODE_ID':node,'CASTLINK_SERVER_ID':node,'CASTLINK_NODE_SECRET':state['nodeSecret'],'CASTLINK_NODE_TYPE':'self-hosted','CASTLINK_ENFORCE_NODE_ADMISSION':'1','CASTLINK_LICENSE_ENFORCE':'0','CASTLINK_CONTROL_PLANE_URL':'','CASTLINK_LICENSE_SERVICE_URL':'','STUDIOLINK_TRANSFER_ORIGIN':'https://'+address,'STUDIOLINK_TRANSFER_SERVER_ID':node}
 env.update(CASTLINK_TURN_ENDPOINT_HOST=address,CASTLINK_TURN_UDP_PORT='3478')
 if 'roomCreationPasswordHash' in state:
  value=state['roomCreationPasswordHash']
  if not isinstance(value,str) or not re.fullmatch(r'[a-f0-9]{64}',value):raise ValueError('Invalid room creation credential configuration')
  env['ROOM_CREATION_PASSWORD_SHA256']=value
 files={'web.env':''.join(k+'='+v+'\n' for k,v in env.items()),'postgres.env':'POSTGRES_USER=castlink\nPOSTGRES_DB=castlink\nPOSTGRES_PASSWORD='+state['password']+'\n','livekit.json':json.dumps({'port':7880,'log_level':'info','rtc':{'tcp_port':7881,'udp_port':7882,'use_external_ip':False,'node_ip':address},'keys':{state['livekitKey']:state['livekitSecret']},'turn':{'enabled':True,'udp_port':3478,'relay_range_start':30000,'relay_range_end':30031,'allow_restricted_peer_cidrs':[address+'/32']}}),'Caddyfile':'{\n admin off\n default_sni '+address+'\n}\nhttps://'+address+' {\n tls {\n  issuer acme {\n   dir https://acme-v02.api.letsencrypt.org/directory\n   profile shortlived\n  }\n }\n @rtc path /rtc /rtc/*\n route @rtc {\n  forward_auth web:3000 {\n   uri /api/media-admission\n   header_up -Upgrade\n   header_up -Connection\n  }\n  reverse_proxy livekit:7880\n }\n reverse_proxy web:3000\n}\n'}
 services={name:{'image':release['images'][name],'platform':'linux/amd64','restart':'unless-stopped'} for name in SERVICES}
 for name,limit in [('web','512m'),('livekit','512m'),('postgres','256m'),('caddy','128m')]:services[name].update(mem_limit=limit,memswap_limit=limit,logging={'driver':'json-file','options':{'max-size':'10m','max-file':'3'}})
 services['postgres'].update(env_file=['postgres.env'],command=['postgres','-c','shared_buffers=64MB','-c','max_connections=50'],volumes=['postgres-data:/var/lib/postgresql/data'],healthcheck={'test':['CMD-SHELL','pg_isready -U castlink -d castlink'],'interval':'5s','timeout':'5s','retries':24})
 services['web'].update(env_file=['web.env'],volumes=['web-data:/data','converter-socket:/run/castlink-converter:ro'],depends_on={'postgres':{'condition':'service_healthy'}})
 services['livekit'].update(command=['--config','/etc/livekit.yaml'],environment={'GOMEMLIMIT':'384MiB','LIVEKIT_RTC_FLEXFEC_UPSTREAM_ENABLED':None},volumes=['./livekit.json:/etc/livekit.yaml:ro'],ports=['7881:7881/tcp','7882:7882/udp','3478:3478/udp','30000-30031:30000-30031/udp'])
 services['caddy'].update(volumes=['./Caddyfile:/etc/caddy/Caddyfile:ro','caddy-data:/data','caddy-config:/config'],ports=['443:443','80:80'],depends_on=['web','livekit'])
 services['presentation-converter']=presentation_converter(release['images']['web'])
 return {'state':state,'files':files,'compose':{'name':'castlink-easy-'+installation_id.replace('-',''),'services':services,'volumes':{k:{} for k in ['postgres-data','web-data','caddy-data','caddy-config','converter-socket','converter-work']}}}
def ports_available(exclude_project=None):
 ids=docker('ps','-q',timeout=30).split()
 own_ports=set()
 if ids:
  containers=json.loads(docker('inspect',*ids,timeout=30))
  for container in containers:
   own=exclude_project and container.get('Config',{}).get('Labels',{}).get('com.docker.compose.project')==exclude_project
   for exposed,bindings in container.get('NetworkSettings',{}).get('Ports',{}).items():
    protocol=exposed.rsplit('/',1)[-1]
    for binding in bindings or []:
     port=int(binding.get('HostPort','0'))
     if own:
      own_ports.add((protocol,port));continue
     if protocol=='tcp' and port in [80,443,7881] or protocol=='udp' and (port in [3478,7882] or 30000<=port<=30031):raise ValueError('Required VPS port is occupied; existing services were preserved')
 for protocol,ports in [(socket.SOCK_STREAM,[80,443,7881]),(socket.SOCK_DGRAM,[3478,7882,*range(30000,30032)])]:
  for port in ports:
   if ('tcp' if protocol==socket.SOCK_STREAM else 'udp',port) in own_ports:continue
   with socket.socket(socket.AF_INET,protocol) as probe:
    try:probe.bind(('0.0.0.0',port))
    except OSError:raise ValueError('Required VPS port is occupied; existing services were preserved')
class ReleaseRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,req,fp,code,msg,headers,newurl):
  url=urllib.parse.urlparse(newurl)
  if url.scheme!='https' or url.hostname not in ['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com']:raise ValueError('Unexpected release redirect')
  return super().redirect_request(req,fp,code,msg,headers,newurl)
def download_release(url,checksum,destination):
 parsed=urllib.parse.urlparse(url)
 if parsed.scheme!='https' or parsed.hostname!='github.com' or parsed.username or parsed.password or not re.fullmatch(r'/resokol/(?:castlink|castlink-releases)/releases/download/[a-zA-Z0-9._-]+/CastLink-Linux\.tar\.gz',parsed.path) or parsed.query or parsed.fragment or not re.fullmatch(r'[a-f0-9]{64}',checksum):raise ValueError('Invalid public release')
 digest=hashlib.sha256();count=0;previous=time.monotonic();last_count=0
 opener=urllib.request.build_opener(ReleaseRedirect())
 with opener.open(urllib.request.Request(url,headers={'User-Agent':'CastLink-Easy-Setup'}),timeout=60) as response,destination.open('xb') as output:
  total=int(response.headers.get('Content-Length','0'))
  while True:
   chunk=response.read(1024*1024)
   if not chunk:break
   count+=len(chunk)
   if count>8*1024**3:raise ValueError('Release is too large')
   output.write(chunk);digest.update(chunk);now=time.monotonic()
   if now-previous>=1:event(stage='download',bytes=count,total=total,bytesPerSecond=int((count-last_count)/(now-previous)));previous=now;last_count=count
 if digest.hexdigest()!=checksum:raise ValueError('Public release SHA256 mismatch')
def prepare_release(folder,progress=None):
 if progress:progress(stage='unpack')
 with tarfile.open(folder/'release.tar.gz','r:gz') as archive:
  for member in archive.getmembers():
   location=Path(member.name)
   if location.is_absolute() or '..' in location.parts or member.issym() or member.islnk() or not (member.isdir() or member.isfile()) or not location.parts or location.parts[0] not in ['LICENSE','THIRD_PARTY_NOTICES','distribution','third_party','payload','scripts']:raise ValueError('Invalid release archive member')
  archive.extractall(folder,filter='data')
 release=json.loads((folder/'payload/release.json').read_text())
 if progress:progress(stage='verify-images')
 digest=hashlib.sha256()
 with (folder/'payload/images.tar.gz').open('rb') as images:
  for chunk in iter(lambda:images.read(1024*1024),b''):digest.update(chunk)
 if digest.hexdigest()!=release.get('imageArchiveSha256'):raise ValueError('Image archive SHA256 mismatch')
 return release
def prepare_database_phase(folder,state,phase):
 # The fixed Node protocol accepts only JSON.stringify bytes, without spaces.
 request={'schemaVersion':1,'installationId':state['installationId'],'nodeId':state['nodeId'],'phase':phase}
 output=compose(folder,'exec','-T','web','node','/app/scripts/setup-database-v1.mjs',body=json.dumps(request,separators=(',',':')))
 expected={**request,'contract':'castlink-database-v1','migrations':{'roomVersions':[1,2,3,4,5,6],'controlVersions':[1,2,3,4,5],'schema':True,'hashes':True},'seed':None if phase=='migrations' else {'installations':1,'accounts':1,'organizations':1,'memberships':1,'nodes':1,'studios':1,'rooms':0}}
 try:
  observed=json.loads(output)
  if json.dumps(observed,sort_keys=True,separators=(',',':'))!=json.dumps(expected,sort_keys=True,separators=(',',':')):raise ValueError()
 except (ValueError,TypeError):raise ValueError('Database preparation acknowledgement refused') from None
def partial_installation(address):
 candidates=[]
 for entry in Path('/opt').glob('castlink-easy-*'):
  if not PROJECT.fullmatch(entry.name):continue
  try:
   folder=scope(entry.name)
   state=json.loads((folder/'.castlink-install.json').read_text())
   if state.get('address')==address and not state.get('completed'):candidates.append((folder,state))
  except (ValueError,OSError,KeyError):
   # An untrusted or damaged matching scope must not be silently reused.
   raise ValueError('Existing Easy Setup scope needs manual inspection') from None
 if len(candidates)>1:raise ValueError('Multiple incomplete Easy Setup scopes need manual inspection')
 return candidates[0] if candidates else None
def verified_partial(folder,state,data):
 installation_id=str(uuid.UUID(hex=folder.name[14:]))
 if state.get('schemaVersion')!=1 or state.get('installationId')!=installation_id or state.get('nodeId')!='srv-'+installation_id.replace('-','') or state.get('address')!=data['host'] or state.get('completed') is not False or state.get('databasePhase') not in ['new','migrations','seed'] or state.get('target')!='remote':raise ValueError('Incomplete installation identity changed')
 if any(not re.fullmatch(r'[a-f0-9]{64}',state.get(name,'')) for name in ['password','livekitSecret','setupToken','session','encryption','nodeSecret']) or not re.fullmatch(r'lk_[a-f0-9]{32}',state.get('livekitKey','')):raise ValueError('Incomplete installation secrets changed')
 digest=hashlib.sha256()
 with (folder/'release.tar.gz').open('rb') as archive:
  for chunk in iter(lambda:archive.read(1024*1024),b''):digest.update(chunk)
 if digest.hexdigest()!=data['releaseSha256']:raise ValueError('Incomplete installation release differs from requested release')
 with tarfile.open(folder/'release.tar.gz','r:gz') as archive:
  manifest=archive.extractfile('payload/release.json')
  if manifest is None or manifest.read()!= (folder/'payload/release.json').read_bytes():raise ValueError('Incomplete installation release manifest changed')
 release=json.loads((folder/'payload/release.json').read_text())
 if release.get('commit')!=data['releaseCommit'] or not release['commit'].startswith(data['releaseCommitPrefix']) or release.get('distributionRepository') not in ('resokol/castlink','resokol/castlink-releases') or not all(value in release.get('capabilities',[]) for value in ['peer-profile-v1','root-ssh-v1']):raise ValueError('Incomplete installation release identity changed')
 images=hashlib.sha256()
 with (folder/'payload/images.tar.gz').open('rb') as archive:
  for chunk in iter(lambda:archive.read(1024*1024),b''):images.update(chunk)
 if images.hexdigest()!=release.get('imageArchiveSha256'):raise ValueError('Incomplete installation image archive changed')
 config=configuration(data['host'],release,installation_id,state)
 previous=without_presentation_converter(config['compose'])
 old=copy.deepcopy(previous)
 for service in old['services'].values():
  for key in ['mem_limit','memswap_limit','logging']:service.pop(key)
 old['services']['postgres'].pop('command')
 old['services']['livekit'].pop('environment')
 old['services']['livekit']['ports']=['7881:7881/tcp','61000-61100:61000-61100/udp','3478:3478/udp','30000-30999:30000-30999/udp']
 current=json.loads((folder/'compose.json').read_text())
 if current not in [old,previous,config['compose']]:raise ValueError('Incomplete installation Compose changed; manual inspection required')
 legacy=json.loads(config['files']['livekit.json']);legacy['rtc'].pop('udp_port');legacy['rtc'].update(port_range_start=61000,port_range_end=61100);legacy['turn']['relay_range_end']=30999
 if json.loads((folder/'livekit.json').read_text()) not in [legacy,json.loads(config['files']['livekit.json'])]:raise ValueError('Incomplete installation LiveKit configuration changed')
 old_web=''.join(line for line in config['files']['web.env'].splitlines(keepends=True) if not line.startswith('NODE_OPTIONS='))
 if (folder/'web.env').read_text() not in [old_web,config['files']['web.env']] or (folder/'postgres.env').read_text()!=config['files']['postgres.env'] or (folder/'Caddyfile').read_text()!=config['files']['Caddyfile']:raise ValueError('Incomplete installation configuration changed')
 return config
def replace_private(folder,name,content):
 temporary=folder/(name+'.new-'+secrets.token_hex(8));private_file(temporary,content);os.replace(temporary,folder/name)
@contextlib.contextmanager
def installation_lock(folder):
 import fcntl
 lock=os.open(folder/'.castlink-update.lock',os.O_WRONLY|os.O_CREAT|os.O_NOFOLLOW,0o600)
 try:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:raise ValueError('VPS update or cleanup is already running') from None
  yield
 finally:os.close(lock)

def deploy(data):
 creation_hash=data.get('roomCreationPasswordHash')
 if creation_hash is not None and (not isinstance(creation_hash,str) or not re.fullmatch(r'[a-f0-9]{64}',creation_hash)):raise ValueError('Invalid room creation credential configuration')
 partial=partial_installation(data['host'])
 installed=discover()
 if installed and (not partial or any(value.get('installationId')!=partial[1]['installationId'] for value in installed)):raise ValueError('CastLink already exists; choose Connect to preserve it')
 ports_available(partial[0].name if partial else None)
 if partial:
  folder,state=partial;release=json.loads((folder/'payload/release.json').read_text())

 else:
  installation_id=str(uuid.uuid4());folder=Path('/opt')/('castlink-easy-'+installation_id.replace('-',''))
  # Publish an installation scope only after the checked release and state exist.
  # A failed download/extraction must not block every later retry.
  with tempfile.TemporaryDirectory(prefix=".castlink-stage-",dir=Path("/opt")) as staging_name:
   staging=Path(staging_name)
   event(stage='download');download_release(data['releaseUrl'],data['releaseSha256'],staging/'release.tar.gz')
   release=prepare_release(staging,event);config=configuration(data['host'],release,installation_id,room_creation_password_hash=creation_hash)
   if release['commit']!=data['releaseCommit'] or not release['commit'].startswith(data['releaseCommitPrefix']) or release.get('distributionRepository') not in ('resokol/castlink','resokol/castlink-releases') or not all(value in release.get('capabilities',[]) for value in ['peer-profile-v1','root-ssh-v1']):raise ValueError('Release commit or capabilities mismatch')
   for name,text in config['files'].items():private_file(staging/name,text)
   private_file(staging/'compose.json',json.dumps(config['compose']));private_file(staging/'.castlink-install.json',json.dumps(config['state']))
   os.rename(staging,folder)
 with installation_lock(folder):
  if partial:
   state=json.loads((folder/'.castlink-install.json').read_text())
   config=verified_partial(folder,state,data)
   for name in ['web.env','livekit.json']:replace_private(folder,name,config['files'][name])
   replace_private(folder,'compose.json',json.dumps(config['compose']))
  return deploy_locked(folder,data,config,release)
def deploy_locked(folder,data,config,release):
 event(stage='images');docker('load','--input',str(folder/'payload/images.tar.gz'))
 # Verify transported RepoTags, without relying on engine-specific Image IDs.
 for image in release['images'].values():docker('image','inspect',image,timeout=30)
 event(stage='start');compose(folder,'up','-d','--pull','never','--no-build',timeout=300)
 deadline=time.monotonic()+180
 while True:
  try:
   compose(folder,'exec','-T','web','node','-e',"require('http').get('http://127.0.0.1:3000/api/setup',r=>{r.resume();r.on('end',()=>process.exit(r.statusCode===200?0:1))}).on('error',()=>process.exit(1))",timeout=20);break
  except ValueError:
   if time.monotonic()>deadline:raise ValueError('CastLink startup deadline exceeded')
   time.sleep(2)
 event(stage='database')
 for phase in ['migrations','seed']:
  prepare_database_phase(folder,config['state'],phase)
  config['state']['databasePhase']=phase
 compose(folder,'exec','-T','web','node','/app/scripts/postgres-migrate.mjs')
 finish="const h=require('node:http');const b=JSON.stringify({mode:'public',serverName:'CastLink'});const q=h.request({hostname:'127.0.0.1',port:3000,path:'/api/setup',method:'POST',headers:{origin:'http://127.0.0.1:3000',host:'127.0.0.1:3000','content-type':'application/json','x-castlink-setup-token':process.env.CASTLINK_SETUP_TOKEN}},r=>{r.resume();r.on('end',()=>process.exit([200,409].includes(r.statusCode)?0:1))});q.on('error',()=>process.exit(1));q.end(b)"
 compose(folder,'exec','-T','web','node','-e',finish,timeout=30)
 verify_setup="require('node:http').get('http://127.0.0.1:3000/api/setup',r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>{try{process.exit(r.statusCode===200&&JSON.parse(b).needsSetup===false?0:1)}catch{process.exit(1)}})}).on('error',()=>process.exit(1))"
 compose(folder,'exec','-T','web','node','-e',verify_setup,timeout=30)
 identity=json.loads(compose(folder,'exec','-T','web','node','/app/scripts/server-profile-store.mjs',body=json.dumps({'action':'identity'}),timeout=30))
 if identity.get('installationId')!=config['state']['installationId'] or identity.get('id')!=config['state']['nodeId'] or identity.get('origin')!='https://'+data['host']:raise ValueError('Installed identity acknowledgement refused')
 config['state']['completed']=True
 replace_private(folder,'.castlink-install.json',json.dumps(config['state']))
 event(stage='ready',identity=identity)
 return retention_finish(folder,release,config['compose'],None,identity)
UPDATE_GUARD="""const c=require('node:crypto');(async()=>{const n=Math.floor(Date.now()/1000),e=v=>Buffer.from(JSON.stringify(v)).toString('base64url'),u=e({alg:'HS256',typ:'JWT'})+'.'+e({iss:process.env.LIVEKIT_API_KEY,nbf:n-5,exp:n+60,video:{roomList:true}}),t=u+'.'+c.createHmac('sha256',process.env.LIVEKIT_API_SECRET).update(u).digest('base64url');const r=await fetch((process.env.LIVEKIT_SERVER_URL||'http://livekit:7880')+'/twirp/livekit.RoomService/ListRooms',{method:'POST',headers:{authorization:'Bearer '+t,'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error();const d=await r.json();if(!d||typeof d!=='object'||Array.isArray(d))throw Error();const a=d.rooms===undefined?[]:d.rooms;if(!Array.isArray(a)||a.some(x=>!x||typeof x!=='object'||Array.isArray(x)||x.numParticipants!==undefined&&(!Number.isInteger(x.numParticipants)||x.numParticipants<0)||x.numParticipants>0))throw Error();console.log('NO_ACTIVE_PARTICIPANTS')})().catch(()=>process.exitCode=1);"""
UPDATE_VERSION="fetch('http://127.0.0.1:3000/api/version',{signal:AbortSignal.timeout(5000)}).then(async r=>{if(!r.ok)throw Error();const v=await r.json();if(typeof v.buildId!=='string')throw Error();console.log(v.buildId)}).catch(()=>process.exitCode=1)"
UPDATE_MIGRATIONS="""const fs=require('node:fs'),c=require('node:crypto'),x={};for(const d of ['/app/infrastructure/postgres','/app/infrastructure/control-plane']){const a=fs.readdirSync(d).filter(n=>/^\\d+.*\\.sql$/.test(n)).sort();if(!a.length)throw Error();for(const n of a)x[d+'/'+n]=c.createHash('sha256').update(fs.readFileSync(d+'/'+n)).digest('hex')}console.log(JSON.stringify(x))"""
def file_sha(location):
 digest=hashlib.sha256()
 with location.open('rb') as source:
  for chunk in iter(lambda:source.read(1048576),b''):digest.update(chunk)
 return digest.hexdigest()
# Durable receipts intentionally record exact tags and local IDs, never a broad
# repository search. Unknown artifacts are preserved rather than adopted.
RETENTION_SYSTEMD_ROOT=Path('/etc/systemd/system')
RETENTION_RECEIPT='.castlink-retention.json'
OWN_IMAGE=re.compile(r'^castlink-easy-(?:web|postgres|livekit|caddy|turntls):[a-f0-9]{40}$')
BACKUP_NAME=re.compile(r'^web-[a-f0-9]{12}-[a-f0-9]{8}$')
def retention_private(location,directory=False):
 info=location.lstat()
 if info.st_uid!=os.getuid() or (not stat.S_ISDIR(info.st_mode) if directory else not stat.S_ISREG(info.st_mode) or info.st_nlink!=1):raise ValueError('VPS retention path changed')
 return info

def retention_identity(folder,installation_id):
 if not UUID.fullmatch(installation_id) or folder.name!='castlink-easy-'+installation_id.replace('-',''):raise ValueError('VPS retention identity changed')
 info=retention_private(folder,True);retention_private(folder/'.castlink-install.json');retention_private(folder/'compose.json')
 state=json.loads((folder/'.castlink-install.json').read_text())
 if state.get('installationId')!=installation_id or state.get('completed') is not True:raise ValueError('VPS retention identity changed')
 model=json.loads((folder/'compose.json').read_text());validate_compose(model,folder.name)
 daemon=docker('info','--format','{{.ID}}',timeout=30).strip()
 if not daemon:raise ValueError('VPS retention Docker unavailable')
 return {'installationId':installation_id,'directoryIdentity':[info.st_dev,info.st_ino],'daemonId':daemon}

def retention_read(folder,identity):
 location=folder/RETENTION_RECEIPT
 if not location.exists():return dict(identity,schemaVersion=1,current=[],previous=[],owned=[],archives=[])
 retention_private(location);record=json.loads(location.read_text())
 if record.get('schemaVersion')!=1 or any(record.get(k)!=v for k,v in identity.items()):raise ValueError('VPS retention identity changed')
 for name in ['current','previous','owned']:
  if not isinstance(record.get(name),list) or any(set(item)!={'tag','id'} or not OWN_IMAGE.fullmatch(item['tag']) or not re.fullmatch(r'sha256:[a-f0-9]{64}',item['id']) for item in record[name]):raise ValueError('VPS retention receipt changed')
 for name in ['successfulVersions','imageVersions']:
  if not isinstance(record.get(name,[]),list):raise ValueError('VPS product history changed')
 for entry in record.get('imageVersions',[]):
  if not isinstance(entry,dict) or set(entry)!={'tag','id','version'} or not OWN_IMAGE.fullmatch(entry['tag']) or not re.fullmatch(r'sha256:[a-f0-9]{64}',entry['id']) or not retention_version_key(entry['version']):raise ValueError('VPS image product version changed')
 for entry in record.get('successfulVersions',[]):
  if not isinstance(entry,dict) or not retention_version_key(entry.get('version')) or not isinstance(entry.get('commit'),str) or not re.fullmatch(r'[a-f0-9]{40}',entry['commit']) or not isinstance(entry.get('images'),list) or not entry['images']:raise ValueError('VPS successful product history changed')
  for item in entry['images']:
   if not isinstance(item,dict) or set(item)!={'tag','id'} or not OWN_IMAGE.fullmatch(item['tag']) or not item['tag'].endswith(':'+entry['commit']) or not re.fullmatch(r'sha256:[a-f0-9]{64}',item['id']):raise ValueError('VPS successful product images changed')
 owned_backups=record.get('ownedBackups',{})
 if not isinstance(owned_backups,dict):raise ValueError('VPS backup ownership receipt changed')
 for name,snapshot in owned_backups.items():
  if not BACKUP_NAME.fullmatch(name) or not isinstance(snapshot,dict) or set(snapshot)!={'directoryIdentity','manifestSha256'}:raise ValueError('VPS backup ownership receipt changed')
  directory=snapshot['directoryIdentity'];digest=snapshot['manifestSha256']
  if not isinstance(directory,list) or len(directory)!=3 or any(type(value) is not int for value in directory) or not isinstance(digest,str) or not re.fullmatch(r'[a-f0-9]{64}',digest):raise ValueError('VPS backup ownership receipt changed')
 return record

def retention_set(tags):
 values=[]
 for tag in sorted(set(tags)):
  if not OWN_IMAGE.fullmatch(tag):continue
  identifier=docker('image','inspect',tag,'--format','{{.Id}}',timeout=30).strip()
  if not re.fullmatch(r'sha256:[a-f0-9]{64}',identifier):raise ValueError('VPS retention image identity unavailable')
  values.append({'tag':tag,'id':identifier})
 return values

def retention_legacy_archives(folder,model):
 # Old web installers predate receipts. Prove their generated transport files
 # using the saved package manifest, still-installed infrastructure, and archive
 # hashes; never adopt an arbitrary matching filename.
 manifest=folder/'payload/release.json'
 if not manifest.exists():return []
 try:
  retention_private(folder/'payload',True);retention_private(manifest)
  release=json.loads(manifest.read_text());commit=release.get('commit','')
  if release.get('schemaVersion')!=1 or release.get('distributionRepository') not in ('resokol/castlink','resokol/castlink-releases') or not re.fullmatch(r'[a-f0-9]{40}',commit):return []
  expected={name:'castlink-easy-'+name+':'+commit for name in release.get('images',{})}
  if release.get('images')!=expected or set(expected) not in [set(SERVICES),set(SERVICES)|{'turntls'}]:return []
  if any(model['services'][name]['image']!=expected[name] for name in ['postgres','livekit','caddy']):return []
  owned=[];images=folder/'payload/images.tar.gz'
  if images.exists():
   retention_private(images)
   digest=file_sha(images)
   if digest==release.get('imageArchiveSha256'):owned.append({'path':'payload/images.tar.gz','sha256':digest})
  archive=folder/'release.tar.gz'
  if archive.exists():
   retention_private(archive)
   with tarfile.open(archive,'r:gz') as transport:
    entry=transport.extractfile('payload/release.json')
    if entry is not None and entry.read(1048577)==manifest.read_bytes():owned.append({'path':'release.tar.gz','sha256':file_sha(archive)})
  return owned
 except (ValueError,OSError,tarfile.TarError,KeyError,TypeError):return []

def retention_track_import(folder,release,previous_model=None):
 installation_id=json.loads((folder/'.castlink-install.json').read_text())['installationId']
 identity=retention_identity(folder,installation_id);record=retention_read(folder,identity)
 imported=retention_set(release['images'].values())
 # A reload is a pending attempt even when Docker returns the same old ID.
 # Its previous healthy version cannot authorize cleanup of this staging load.
 loaded={(item['tag'],item['id']) for item in imported}
 record['imageVersions']=[item for item in record.get('imageVersions',[]) if (item['tag'],item['id']) not in loaded]
 if not record['current'] and previous_model is not None:
  record['current']=retention_previous_set(record,previous_model,None)
  imported+=record['current']
 record['owned']=[dict(item) for item in {tuple(sorted(item.items())) for item in record['owned']+imported}]
 replace_private(folder,RETENTION_RECEIPT,json.dumps(record))

def retention_version_key(value):
 if not isinstance(value,str):return None
 match=re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?',value)
 if not match:return None
 parts=match[4].split('.') if match[4] else []
 if any(p.isdigit() and len(p)>1 and p.startswith('0') for p in parts):return None
 return (*map(int,match.group(1,2,3)),not bool(parts),tuple((0,int(p)) if p.isdigit() else (1,p) for p in parts))

def web_retained_images(record):
    """Sibling evidence adds protection; known expired ownership adds none."""
    def entries(value):
        if not isinstance(value, list): raise ValueError('Invalid sibling web image inventory')
        for item in value:
            if (not isinstance(item, dict) or not isinstance(item.get('tag'), str) or not OWN_IMAGE.fullmatch(item['tag'])
                    or not isinstance(item.get('id'), str) or not re.fullmatch(r'sha256:[a-f0-9]{64}', item['id'])):
                raise ValueError('Invalid sibling web image identity')
        return value
    protected = entries(record.get('current')) + entries(record.get('previous'))
    owned = entries(record.get('owned'))
    history = record.get('successfulVersions', [])
    if not isinstance(history, list): raise ValueError('Invalid sibling web product history')
    for release in history:
        if (not isinstance(release, dict) or not retention_version_key(release.get('version'))
                or not isinstance(release.get('commit'), str) or not re.fullmatch(r'[a-f0-9]{40}', release['commit'])):
            raise ValueError('Invalid sibling web product version')
        images = entries(release.get('images'))
        if not images or any(not item['tag'].endswith(':' + release['commit']) for item in images):
            raise ValueError('Invalid sibling web successful images')
        protected += images
    provenance = record.get('imageVersions', [])
    if not isinstance(provenance, list): raise ValueError('Invalid sibling web product provenance')
    versions = {}
    for item in entries(provenance):
        version = retention_version_key(item.get('version'))
        if not version: raise ValueError('Invalid sibling web product provenance')
        pair = (item['tag'], item['id'])
        if pair in versions and versions[pair] != version: raise ValueError('Conflicting sibling web product provenance')
        versions[pair] = version
    current = retention_version_key(history[0]['version']) if history else None
    for item in owned:
        version = versions.get((item['tag'], item['id']))
        # Old receipts have no version evidence. Reloaded pending pairs have
        # their provenance cleared and remain protected until healthy success.
        if not version or not current or version > current: protected.append(item)
    return protected

def retention_history_refs(sibling):
 refs=set()
 operator=sibling/'.castlink-production-parent-images.json'
 if operator.exists() or operator.is_symlink():
  retention_private(operator);record=json.loads(operator.read_text())
  references=record.get('sharedImages') if isinstance(record,dict) and record.get('schemaVersion')==1 else None
  if not isinstance(references,list):raise ValueError('Unknown sibling operator image protection')
  for entry in references:
   if not isinstance(entry,dict) or set(entry)!={'tag','id'} or not isinstance(entry['tag'],str) or not re.fullmatch(r'castlink-easy-web:[a-f0-9]{40}',entry['tag']) or not isinstance(entry['id'],str) or not re.fullmatch(r'sha256:[a-f0-9]{64}',entry['id']):raise ValueError('Invalid sibling operator image protection')
   refs.update(entry.values())
 for filename in ['.castlink-image-ownership.json','.castlink-retention.json','.castlink-owned.json']:
  location=sibling/filename
  if not location.exists() and not location.is_symlink():continue
  retention_private(location);record=json.loads(location.read_text())
  if not isinstance(record,dict) or record.get('schemaVersion')!=1:raise ValueError('Unknown sibling VPS retention metadata')
  if filename=='.castlink-retention.json' and all(name in record for name in ['current','previous','owned','directoryIdentity','daemonId']):
   for entry in web_retained_images(record):refs.update([entry['tag'],entry['id']])
   continue
  if filename=='.castlink-retention.json' and record.get('owner')!='castlink-windows-retention-v1':raise ValueError('Unknown sibling VPS retention metadata')
  history_name='successfulReleases' if filename=='.castlink-image-ownership.json' else 'successfulImageSets'
  history=record.get(history_name,[])
  if not isinstance(history,list) or not isinstance(record.get('images'),list):raise ValueError('Invalid sibling VPS image history')
  for release in history:
   if not isinstance(release,dict) or not isinstance(release.get('commit'),str) or not re.fullmatch(r'[a-f0-9]{40}',release['commit']):raise ValueError('Invalid sibling VPS image history')
   if 'version' in release and not retention_version_key(release['version']):raise ValueError('Invalid sibling VPS product version')
   images=release.get('images')
   if history_name=='successfulReleases':
    if not isinstance(images,dict):raise ValueError('Invalid sibling VPS image history')
    images=list(images.values())
   if not isinstance(images,list) or not images or any(not isinstance(tag,str) or not OWN_IMAGE.fullmatch(tag) or not tag.endswith(':'+release['commit']) for tag in images):raise ValueError('Invalid sibling VPS image history')
   refs.update(images)
  current=retention_version_key(history[0].get('version')) if history else None
  for entry in record['images']:
   if not isinstance(entry,dict) or not isinstance(entry.get('tag'),str) or not OWN_IMAGE.fullmatch(entry['tag']) or not isinstance(entry.get('id'),str) or not re.fullmatch(r'sha256:[a-f0-9]{64}',entry['id']):raise ValueError('Invalid sibling VPS image inventory')
   if 'version' in entry and not retention_version_key(entry['version']):raise ValueError('Invalid sibling VPS product version')
   if not entry.get('version') or not current or retention_version_key(entry['version'])>current:refs.add(entry['tag'])
   if entry['tag'] in refs:refs.add(entry['id'])
 return refs

def retention_previous_set(record,previous_model,backup):
 # A healthy image can survive a lost maintenance-clear acknowledgement before
 # postcommit bookkeeping. Reconcile from the exact pre-update runtime image,
 # rather than promote an older receipt's current set as the rollback version.
 reference=previous_model['services']['web']['image']
 prefix=None
 if backup is not None:
  previous=json.loads((backup/'backup.json').read_text()).get('previousBuildId','')
  if isinstance(previous,str) and re.search(r'-[a-f0-9]{12}$',previous):prefix=previous[-12:]
 candidates=[item for item in record['owned'] if item['tag'].startswith('castlink-easy-web:') and (item['tag']==reference or item['id']==reference) and (prefix is None or item['tag'].split(':')[1].startswith(prefix))]
 commits={item['tag'].split(':')[1] for item in candidates}
 if len(commits)==1:
  commit=next(iter(commits));return [item for item in record['owned'] if item['tag'].endswith(':'+commit)]
 if len(commits)>1:raise ValueError('VPS previous successful image set is ambiguous')
 if OWN_IMAGE.fullmatch(reference):return retention_set(service['image'] for service in previous_model['services'].values())
 raise ValueError('VPS previous successful image set unavailable')

def retention_successful_versions(record,release,current,previous,backup):
 version=release.get('version');key=retention_version_key(version)
 if version is not None and not key:raise ValueError('Invalid successful VPS product version')
 if not key:return
 commit=release.get('commit','')
 if not re.fullmatch(r'[a-f0-9]{40}',commit) or any(not item['tag'].endswith(':'+commit) for item in current):raise ValueError('VPS successful release identity changed')
 successful={'version':version,'commit':commit,'images':current};candidates=[successful];previous_version=None
 # The backup captured the actual healthy runtime build before the update.
 # Bind its full semantic version to the exact full-commit image inventory.
 if backup is not None:
  build=json.loads((backup/'backup.json').read_text()).get('previousBuildId','')
  match=re.fullmatch(r'(.+)-([a-f0-9]{12})',build) if isinstance(build,str) else None
  commits={item['tag'].split(':')[1] for item in previous}
  if match and retention_version_key(match[1]) and len(commits)==1 and next(iter(commits)).startswith(match[2]):
   previous_version=match[1];candidates.append({'version':previous_version,'commit':next(iter(commits)),'images':previous})
 candidates+=record.get('successfulVersions',[])
 lower=sorted({retention_version_key(item['version']) for item in candidates if retention_version_key(item['version'])<key},reverse=True)[:2]
 kept=[];seen=set()
 for item in candidates:
  item_key=retention_version_key(item['version'])
  if item_key in seen or (item_key<key and item_key not in lower):continue
  seen.add(item_key);kept.append(item)
 record['successfulVersions']=kept
 provenance={(item['tag'],item['id']):item for item in record.get('imageVersions',[])}
 for item in candidates[:2] if previous_version else candidates[:1]:
  for image in item['images']:provenance[(image['tag'],image['id'])]=dict(image,version=item['version'])
 record['imageVersions']=list(provenance.values())
 earlier=[item for item in kept if retention_version_key(item['version'])<key]
 # Preserve the legacy fields for older readers while making previous refer
 # to the previous product version, rather than a superseded same-version build.
 if previous_version is not None or previous==current:
  record['previous']=max(earlier,key=lambda item:retention_version_key(item['version']))['images'] if earlier else []

def retention_commit(folder,release,previous_model,backup=None):
 installation_id=json.loads((folder/'.castlink-install.json').read_text())['installationId']
 identity=retention_identity(folder,installation_id);record=retention_read(folder,identity)
 current=retention_set(release['images'].values())
 previous=retention_previous_set(record,previous_model,backup)
 if record['current']!=current:record['previous']=previous;record['current']=current
 record['owned']=[dict(item) for item in {tuple(sorted(item.items())) for item in record['owned']+previous+current}]
 retention_successful_versions(record,release,current,previous,backup)
 if backup is not None:
  if not backup.name.startswith('web-'+release['commit'][:12]+'-'):raise ValueError('VPS backup release identity changed')
  record.setdefault('ownedBackups',{})[backup.name]=retention_backup_identity(folder,backup)
  record['latestBackup']=backup.name
  if not record['archives']:record['archives']=retention_legacy_archives(folder,previous_model)
 # Only archives from the checked initial installation are adopted. Temporary
 # update directories are removed by their owning transaction, under this lock.
 if backup is None:
  for name in ['release.tar.gz','payload/images.tar.gz']:
   location=folder/name
   if location.exists():
    if name.startswith('payload/'):retention_private(folder/'payload',True)
    retention_private(location)
    record['archives']=[a for a in record['archives'] if a['path']!=name]+[{'path':name,'sha256':file_sha(location)}]
 replace_private(folder,RETENTION_RECEIPT,json.dumps(record))


def retention_references(folder):
 refs=set();ids=docker('ps','-aq',timeout=30).split()
 if ids:
  containers=json.loads(docker('inspect',*ids,timeout=30))
  for container in containers:
   refs.add(container['Image']);refs.add(container.get('Config',{}).get('Image',''))
 # Inspect all sibling Compose files, including projects whose containers have
 # stopped or have not been created. An unreadable project fails closed.
 for sibling in folder.parent.iterdir():
  if not sibling.is_dir():continue
  if sibling!=folder:refs.update(retention_history_refs(sibling))
  for name in ['compose.json','compose.yaml','compose.yml','docker-compose.yml','docker-compose.yaml']:
   location=sibling/name
   if not location.exists():continue
   if name!='compose.json':raise ValueError('VPS retention cannot prove sibling Compose references')
   value=json.loads(location.read_text())
   for service in value.get('services',{}).values():
    image=service.get('image')
    if not isinstance(image,str):raise ValueError('VPS retention cannot prove sibling Compose references')
    refs.add(image)
 return refs

def retention_backup_identity(folder,backup):
 if backup.parent!=folder/'backups' or not BACKUP_NAME.fullmatch(backup.name):raise ValueError('VPS backup path changed')
 retention_private(backup.parent,True);info=retention_private(backup,True)
 manifest=backup/'backup.json';retention_private(manifest)
 return {'directoryIdentity':[info.st_dev,info.st_ino,info.st_ctime_ns],'manifestSha256':file_sha(manifest)}

def retention_backup(folder,backup,installation_id,ownership):
 if retention_backup_identity(folder,backup)!=ownership:raise ValueError('VPS backup ownership changed')
 record=json.loads((backup/'backup.json').read_text())
 required={'compose.json','web.env','postgres.env','livekit.json','Caddyfile','.castlink-install.json'}
 hashes=record.get('fileHashes',{});data=record.get('dataHashes',{})
 if record.get('installationId')!=installation_id or record.get('status')!='updated' or set(hashes) not in [required,required|{'turn-helper-entrypoint.sh'}] or set(data)!={'postgres.dump','web-data.tar'}:raise ValueError('VPS backup verification failed')
 if {p.name for p in backup.iterdir()}!=set(hashes)|set(data)|{'backup.json'}:raise ValueError('VPS backup contains unknown files')
 for name,digest in {**hashes,**data}.items():
  retention_private(backup/name)
  if file_sha(backup/name)!=digest:raise ValueError('VPS backup verification failed')
 model=json.loads((backup/'compose.json').read_text());validate_compose(model,folder.name)
 if json.loads((backup/'.castlink-install.json').read_text()).get('installationId')!=installation_id:raise ValueError('VPS backup identity changed')
 with (backup/'postgres.dump').open('rb') as source:
  if source.read(5)!=b'PGDMP':raise ValueError('VPS backup verification failed')
 docker('run','--rm','-i','--pull','never','--network','none','--read-only','--entrypoint','pg_restore',model['services']['postgres']['image'],'--file=/dev/null',input_file=backup/'postgres.dump',timeout=120)
 with tarfile.open(backup/'web-data.tar','r:') as archive:
  if not archive.getmembers():raise ValueError('VPS backup verification failed')
  for member in archive:
   if member.isfile():
    source=archive.extractfile(member)
    for chunk in iter(lambda:source.read(1024*1024),b''):pass
 if retention_backup_identity(folder,backup)!=ownership:raise ValueError('VPS backup ownership changed')

def retention_remember_staging(folder,stage):
 if stage.parent!=folder or not re.fullmatch(r'\.castlink-update-[a-z0-9_]{8}',stage.name):raise ValueError('VPS update staging scope changed')
 installation_id=json.loads((folder/'.castlink-install.json').read_text())['installationId']
 identity=retention_identity(folder,installation_id);record=retention_read(folder,identity)
 info=retention_private(stage,True);files=[];directories=[]
 for location in stage.rglob('*'):
  relative=location.relative_to(stage).as_posix()
  if location.is_dir():retention_private(location,True);directories.append(relative)
  else:retention_private(location);files.append({'path':relative,'sha256':file_sha(location)})
 entry={'path':stage.name,'directoryIdentity':[info.st_dev,info.st_ino],'files':files,'directories':directories}
 record['staging']=[item for item in record.get('staging',[]) if item.get('path')!=stage.name]+[entry]
 replace_private(folder,RETENTION_RECEIPT,json.dumps(record))

def retention_cleanup_staging(folder,record):
 remaining=[]
 for entry in record.get('staging',[]):
  name=entry.get('path','')
  if not re.fullmatch(r'\.castlink-update-[a-z0-9_]{8}',name):raise ValueError('VPS update staging receipt changed')
  stage=folder/name
  if not stage.exists() and not stage.is_symlink():continue
  info=retention_private(stage,True)
  if [info.st_dev,info.st_ino]!=entry.get('directoryIdentity'):remaining.append(entry);continue
  for artifact in entry.get('files',[]):
   relative=Path(artifact.get('path',''))
   if relative.is_absolute() or '..' in relative.parts or not relative.parts:raise ValueError('VPS update staging receipt changed')
   location=stage/relative
   if not location.exists() and not location.is_symlink():continue
   for parent in location.parents:
    if parent==folder:break
    retention_private(parent,True)
   retention_private(location)
   if file_sha(location)==artifact.get('sha256'):location.unlink()
  # Remove only directories captured by this verified extraction and only when
  # empty. Changed/unreceipted files and directories are never removed.
  for name in sorted(entry.get('directories',[]),key=lambda value:len(Path(value).parts),reverse=True):
   relative=Path(name)
   if relative.is_absolute() or '..' in relative.parts or not relative.parts:raise ValueError('VPS update staging receipt changed')
   location=stage/relative
   if not location.exists():continue
   retention_private(location,True)
   try:location.rmdir()
   except OSError:pass
  try:stage.rmdir()
  except OSError:remaining.append(entry)
 record['staging']=remaining
 return bool(remaining)

def retention_cleanup_locked(folder,installation_id):
 identity=retention_identity(folder,installation_id);record=retention_read(folder,identity)
 refs=retention_references(folder)|{v for item in record['current']+record['previous'] for v in item.values()}
 for release in record.get('successfulVersions',[]):
  refs.update(v for item in release['images'] for v in item.values())
 current=retention_version_key(record['successfulVersions'][0]['version']) if record.get('successfulVersions') else None
 versions={(entry['tag'],entry['id']):retention_version_key(entry['version']) for entry in record.get('imageVersions',[])}
 for item in record['owned']:
  version=versions.get((item['tag'],item['id']))
  if not version or not current or version>current:refs.update(item.values())
 owned=record['owned'];known={item['tag']:item['id'] for item in owned};remaining=[]
 for item in owned:
  tag=item['tag'];identifier=item['id']
  if tag in refs:remaining.append(item);continue
  try:observed=json.loads(docker('image','inspect',tag,timeout=30))[0]
  except (ValueError,subprocess.SubprocessError):remaining.append(item);continue
  if observed.get('Id')!=identifier:remaining.append(item);continue
  aliases=observed.get('RepoTags') or []
  if identifier in refs:
   # An obsolete owned alias of a retained ID can be retired only when another
   # exact protected tag keeps that ID. Exact container/Compose tags stay above.
   if not any(alias!=tag and alias in refs for alias in aliases):remaining.append(item);continue
  elif any(alias in refs or known.get(alias)!=identifier for alias in aliases):remaining.append(item);continue
  if retention_identity(folder,installation_id)!=identity:raise ValueError('VPS retention identity changed')
  docker('image','rm','--no-prune',tag,timeout=60) # No force; Docker rejects newly acquired container references.
 record['owned']=remaining
 record['imageVersions']=[entry for entry in record.get('imageVersions',[]) if any(item['tag']==entry['tag'] and item['id']==entry['id'] for item in remaining)]
 backups=folder/'backups';verified=[];backup_warning=False;owned_backups=record.get('ownedBackups',{})
 if backups.exists():
  retention_private(backups,True)
  for backup in backups.iterdir():
   # Valid contents and an automatic-looking name alone do not establish ownership.
   if backup.name not in owned_backups:continue
   try:retention_backup(folder,backup,installation_id,owned_backups[backup.name]);verified.append(backup)
   except (ValueError,OSError,tarfile.TarError,subprocess.SubprocessError):backup_warning=True;continue
  if verified:
   latest=next((b for b in verified if b.name==record.get('latestBackup')),max(verified,key=lambda b:b.stat().st_mtime_ns))
   for backup in verified:
    if backup==latest:continue
    retention_backup(folder,latest,installation_id,owned_backups[latest.name])
    retention_backup(folder,backup,installation_id,owned_backups[backup.name])
    shutil.rmtree(backup)
    del owned_backups[backup.name]
 archives=[]
 for artifact in record.get('archives',[]):
  if artifact.get('path') not in ['release.tar.gz','payload/images.tar.gz']:raise ValueError('VPS retention archive receipt changed')
  location=folder/artifact['path']
  if not location.exists():continue
  if artifact['path'].startswith('payload/'):retention_private(folder/'payload',True)
  retention_private(location)
  if file_sha(location)==artifact['sha256']:location.unlink()
  else:archives.append(artifact)
 record['archives']=archives
 staging_warning=retention_cleanup_staging(folder,record)
 record['lastCleanup']={'status':'warning' if backup_warning or staging_warning else 'success','time':int(time.time())}
 replace_private(folder,RETENTION_RECEIPT,json.dumps(record))
 if backup_warning:event(stage='cleanup',warning='Unverified VPS backup preserved; last verified snapshot retained')
 return {'outcome':'cleaned','installationId':installation_id,'cleanupWarning':backup_warning or staging_warning}

def retention_units(folder,installation_id):
 if not UUID.fullmatch(installation_id) or folder.name!='castlink-easy-'+installation_id.replace('-',''):raise ValueError('VPS retention schedule identity changed')
 helper=folder/'.castlink-retention.py'
 if not re.fullmatch(r'/[a-zA-Z0-9_./-]+',str(helper)):raise ValueError('VPS retention scheduler path changed')
 name='castlink-retention-'+installation_id.replace('-','')
 marker='# CastLink VPS retention '+installation_id+' '+str(folder)+'\n'
 return {name+'.service':marker+'[Unit]\nDescription=CastLink scoped VPS disk retention\n\n[Service]\nType=oneshot\nExecStart=/usr/bin/python3 '+str(helper)+' --retention '+installation_id+'\nTimeoutStartSec=1800\n',name+'.timer':marker+'[Unit]\nDescription=Hourly CastLink scoped VPS disk retention\n\n[Timer]\nOnCalendar=hourly\nPersistent=true\nUnit='+name+'.service\n\n[Install]\nWantedBy=timers.target\n'}

def retention_owned_units(units):
 for name,content in units.items():
  location=RETENTION_SYSTEMD_ROOT/name
  if not location.exists() and not location.is_symlink():continue
  retention_private(location)
  if location.read_text()!=content:raise ValueError('VPS retention schedule ownership changed')

def retention_remove_schedule(folder,installation_id):
 units=retention_units(folder,installation_id);retention_owned_units(units)
 if not any((RETENTION_SYSTEMD_ROOT/name).exists() for name in units):return
 timer=next(name for name in units if name.endswith('.timer'))
 run(['systemctl','disable','--now',timer],timeout=30)
 for name in units:(RETENTION_SYSTEMD_ROOT/name).unlink(missing_ok=True)
 run(['systemctl','daemon-reload'],timeout=30)

def retention_schedule(folder,installation_id):
 helper=folder/'.castlink-retention.py';units=retention_units(folder,installation_id)
 retention_owned_units(units)
 source=globals().get('RETENTION_SOURCE')
 if not isinstance(source,str) or not source:raise ValueError('VPS retention helper source unavailable')
 if helper.exists():
  retention_private(helper)
  if not helper.read_text().startswith('"""Fixed root-SSH operations for Easy Setup VPS scopes.'):raise ValueError('VPS retention helper ownership changed')
 replace_private(folder,helper.name,source)
 for name,content in units.items():
  replace_private(RETENTION_SYSTEMD_ROOT,name,content);os.chmod(RETENTION_SYSTEMD_ROOT/name,0o644)
 run(['systemctl','daemon-reload'],timeout=30)
 timer=next(name for name in units if name.endswith('.timer'))
 # Enable only the timer. Its service never starts Docker or application services.
 run(['systemctl','enable','--now',timer],timeout=30)
 if run(['systemctl','is-enabled',timer],timeout=30).strip()!='enabled' or run(['systemctl','is-active',timer],timeout=30).strip()!='active':raise ValueError('VPS retention hourly scheduler unavailable')

def retention_postcommit(folder,release,previous_model,backup=None):
 retention_commit(folder,release,previous_model,backup)
 installation_id=json.loads((folder/'.castlink-install.json').read_text())['installationId'];schedule_failed=False
 try:retention_schedule(folder,installation_id)
 except Exception:schedule_failed=True
 result=retention_cleanup_locked(folder,installation_id)
 if schedule_failed:
  identity=retention_identity(folder,installation_id);record=retention_read(folder,identity)
  record['lastCleanup']={'status':'warning','time':int(time.time()),'scheduler':'unavailable'};replace_private(folder,RETENTION_RECEIPT,json.dumps(record))
  raise ValueError('VPS retention hourly scheduler unavailable')
 return result

def retention_finish(folder,release,previous_model,backup,result):
 try:
  report=retention_postcommit(folder,release,previous_model,backup)
  if report.get('cleanupWarning'):result['cleanupWarning']=True
 except Exception:
  result['cleanupWarning']=True;event(stage='cleanup',warning='VPS retention incomplete; healthy installation preserved')
 return result

def retention(data):
 installation_id=data.get('installationId','')
 if not UUID.fullmatch(installation_id):raise ValueError('Invalid installation')
 project='castlink-easy-'+installation_id.replace('-','')
 try:folder=scope(project)
 except FileNotFoundError:
  # Retire only our exact units when an external uninstaller removed the scope.
  folder=Path('/opt')/project
  if folder.exists() or folder.is_symlink():raise
  retention_remove_schedule(folder,installation_id)
  return {'outcome':'absent','installationId':installation_id}
 with installation_lock(folder):
  if run(['systemctl','is-active','docker.service'],timeout=30).strip()!='active':raise ValueError('VPS Docker is inactive; retention deferred')
  return retention_cleanup_locked(folder,installation_id)

def update_identity(folder):return json.loads(compose(folder,'exec','-T','web','node','/app/scripts/server-profile-store.mjs',body=json.dumps({'action':'identity'}),timeout=30))
def update_build(folder):return compose(folder,'exec','-T','web','node','-e',UPDATE_VERSION,timeout=15).strip()
def update_no_participants(folder):
 try:
  if compose(folder,'exec','-T','web','node','-e',UPDATE_GUARD,timeout=20).strip()!='NO_ACTIVE_PARTICIPANTS':raise ValueError()
 except (ValueError,subprocess.SubprocessError):raise ValueError('Active VPS sessions or session check unavailable') from None
def update_offline_no_participants(folder,image):
 try:
  result=docker('run','--rm','--network',folder.name+'_default','--env-file',str(folder/'web.env'),'--entrypoint','node',image,'-e',UPDATE_GUARD,timeout=30).strip()
  if result!='NO_ACTIVE_PARTICIPANTS':raise ValueError()
 except (ValueError,subprocess.SubprocessError):raise ValueError('Active VPS sessions or session check unavailable') from None
def update_maintenance(folder,image,enabled,token,allow_missing=False):
 volume='type=volume,source='+folder.name+'_web-data,target=/data'
 content='castlink-vps-update-v1:'+token+'\n'
 program="const fs=require('node:fs');const p='/data/.castlink-update-maintenance',v="+json.dumps(content)+";"+("fs.writeFileSync(p,v,{flag:'wx',mode:0o600});console.log('MAINTENANCE_SET')" if enabled else "try{if(!fs.lstatSync(p).isFile()||fs.readFileSync(p,'utf8')!==v)throw Error();fs.unlinkSync(p)}catch(e){if(e.code!=='ENOENT'||"+('false' if allow_missing else 'true')+")throw e}console.log('MAINTENANCE_CLEARED')")
 expected='MAINTENANCE_SET' if enabled else 'MAINTENANCE_CLEARED'
 if enabled is None:
  program="const fs=require('node:fs');if(fs.existsSync('/data/.castlink-update-maintenance'))throw Error();console.log('MAINTENANCE_ABSENT')";expected='MAINTENANCE_ABSENT'
 if docker('run','--rm','--network','none','--mount',volume,'--entrypoint','node',image,'-e',program,timeout=30).strip()!=expected:raise ValueError('VPS maintenance gate unavailable')
def update_resources(folder,model):
 ids={};web_id=None;web_image=None
 for service in model['services']:
  values=compose(folder,'ps',*(['-a'] if service=='presentation-converter' else []),'-q',service,timeout=30).split()
  if len(values)!=1:raise ValueError('VPS installation resources changed')
  observed=json.loads(docker('inspect',values[0],timeout=30))[0]
  labels=observed.get('Config',{}).get('Labels',{})
  if labels.get('com.docker.compose.project')!=folder.name or labels.get('com.docker.compose.service')!=service or (service!='presentation-converter' and not observed.get('State',{}).get('Running')):raise ValueError('VPS installation resources changed')
  if service=='web':
   mounts=observed.get('Mounts',[])
   expected={(folder.name+'_web-data','/data')}
   if 'presentation-converter' in model['services']:expected.add((folder.name+'_converter-socket','/run/castlink-converter'))
   if len(mounts)!=len(expected) or any(m.get('Type')!='volume' for m in mounts) or {(m.get('Name'),m.get('Destination')) for m in mounts}!=expected or any(m.get('Destination')=='/run/castlink-converter' and m.get('RW') is not False for m in mounts):raise ValueError('VPS installation resources changed')
   web_id=observed['Id'];web_image=observed['Image']
   if docker('image','inspect',model['services']['web']['image'],'--format','{{.Id}}',timeout=30).strip()!=web_image:raise ValueError('VPS installation resources changed')
  elif service=='presentation-converter':
   if model['services'][service]['image']!=model['services']['web']['image'] or docker('image','inspect',model['services'][service]['image'],'--format','{{.Id}}',timeout=30).strip()!=observed.get('Image'):raise ValueError('VPS installation resources changed')
  else:
   if service=='postgres':
    mounts=observed.get('Mounts',[])
    if len(mounts)!=1 or mounts[0].get('Type')!='volume' or mounts[0].get('Name')!=folder.name+'_postgres-data' or mounts[0].get('Destination')!='/var/lib/postgresql/data':raise ValueError('VPS installation resources changed')
   ids[service]=observed['Id']
 return ids,web_id,web_image
def update_migrations(folder,image):
 try:
  current=json.loads(compose(folder,'exec','-T','web','node','-e',UPDATE_MIGRATIONS,timeout=30))
  candidate=json.loads(docker('run','--rm','--network','none','--read-only','--entrypoint','node',image,'-e',UPDATE_MIGRATIONS,timeout=30))
  if not current or current!=candidate:raise ValueError()
 except (ValueError,subprocess.SubprocessError):raise ValueError('VPS release needs a database migration') from None
def update_release_tags(stage,release):
 # The complete compressed archive was already hashed by prepare_release.
 # Streaming avoids a full layer decompression just to locate Docker metadata.
 with tarfile.open(stage/'payload/images.tar.gz','r|gz') as archive:
  for member in archive:
   if member.name!='manifest.json':continue
   entry=archive.extractfile(member)
   if entry is None:raise ValueError('VPS update release identity changed')
   body=entry.read(1048577)
   if len(body)>1048576:raise ValueError('VPS update release identity changed')
   manifest=json.loads(body)
   if {tag for image in manifest for tag in image.get('RepoTags',[])}!=set(release['images'].values()):raise ValueError('VPS update release identity changed')
   return
  raise ValueError('VPS update release identity changed')
def update_space(folder,archive=None):
 # Covers the release, imported images and backups before interruption.
 sizes=compose(folder,'exec','-T','web','node','-e',"const fs=require('node:fs');let n=0;function walk(p){for(const e of fs.readdirSync(p,{withFileTypes:true})){const q=p+'/'+e.name;if(e.isDirectory())walk(q);else if(e.isFile())n+=fs.statSync(q).size}}walk('/data');console.log(n)",timeout=30).strip()
 database=compose(folder,'exec','-T','postgres','psql','-X','-A','-t','-U','castlink','-d','castlink','-c',"SELECT pg_database_size('castlink')",timeout=30).strip()
 if not sizes.isdigit() or not database.isdigit():raise ValueError('VPS backup space unavailable')
 required=3*(int(sizes)+int(database))+1024**3+(3*archive.stat().st_size if archive and archive.exists() else 0)
 if shutil.disk_usage(folder).free<required:raise ValueError('VPS backup space unavailable')
def update_health(folder,data,expected):
 origin=urllib.parse.urlparse(data['origin']);context=ssl.create_default_context()
 if data.get('ca'):context.load_verify_locations(cadata=data['ca'])
 for attempt in range(30):
  try:
   if update_build(folder)!=expected:raise ValueError()
   identity=update_identity(folder)
   if identity.get('installationId')!=data['installationId'] or identity.get('origin')!=data['origin']:raise ValueError()
   with socket.create_connection((data['host'],443),timeout=8) as raw,context.wrap_socket(raw,server_hostname=origin.hostname) as connection:
    connection.sendall(('GET /api/version HTTP/1.1\r\nHost: '+origin.hostname+'\r\nConnection: close\r\n\r\n').encode())
    response=http.client.HTTPResponse(connection);response.begin();body=response.read(65537)
    if response.status!=200 or len(body)>65536 or json.loads(body).get('buildId')!=expected:raise ValueError()
   return
  except (ValueError,OSError,http.client.HTTPException,subprocess.SubprocessError):
   if attempt==29:raise ValueError('VPS update health deadline exceeded') from None
   time.sleep(2)
def update_unchanged(folder,record,model):
 for name,digest in record['fileHashes'].items():
  if name!='compose.json' and file_sha(folder/name)!=digest:raise ValueError('VPS installation resources changed')
 for service,identifier in record['infrastructureIds'].items():
  if compose(folder,'ps','-q',service,timeout=30).strip()!=identifier or docker('inspect',identifier,'--format','{{.State.Running}}',timeout=30).strip()!='true':raise ValueError('VPS installation resources changed')
def update(data):
 installation_id=data.get('installationId','')
 if not UUID.fullmatch(installation_id):raise ValueError('Invalid installation')
 folder=scope('castlink-easy-'+installation_id.replace('-',''));handlers={}
 def interrupted(signum,frame):raise ValueError('VPS update interrupted')
 with installation_lock(folder):
  try:
   for name in [getattr(signal,'SIGHUP',None),signal.SIGTERM]:
    if name is not None:handlers[name]=signal.signal(name,interrupted)
   return update_locked(folder,data)
  finally:
   for name,handler in handlers.items():signal.signal(name,handler)
def owned_converter_work(project):
 # Prove absence or exact ownership before an update can introduce this work volume.
 name=project+'_converter-work'
 names=docker('volume','ls','--format','{{.Name}}','--filter','name=^'+name+'$',timeout=30).splitlines()
 if not names:return False
 if names!=[name]:raise ValueError('VPS converter work ownership changed')
 observed=json.loads(docker('volume','inspect',name,timeout=30))
 if len(observed)!=1 or observed[0].get('Name')!=name:raise ValueError('VPS converter work ownership changed')
 labels=observed[0].get('Labels') or {}
 if labels.get('com.docker.compose.project')!=project or labels.get('com.docker.compose.volume')!='converter-work':raise ValueError('VPS converter work ownership changed')
 return True
def remove_new_converter_work(project):
 if not owned_converter_work(project):return
 name=project+'_converter-work'
 if docker('ps','-aq','--filter','volume='+name,timeout=30).strip():raise ValueError('VPS converter work is still in use')
 docker('volume','rm',name,timeout=30) # Docker also refuses removal when any container still holds it.
def update_locked(folder,data):
 state=json.loads((folder/'.castlink-install.json').read_text());identity=update_identity(folder)
 if state.get('installationId')!=data['installationId'] or state.get('completed') is not True or identity.get('installationId')!=data['installationId'] or identity.get('origin')!=data.get('origin'):raise ValueError('VPS update target identity changed')
 origin=urllib.parse.urlparse(data['origin'])
 if origin.scheme!='https' or not origin.hostname or origin.port not in [None,443] or origin.path not in ['', '/'] or origin.username or origin.password or origin.query or origin.fragment:raise ValueError('VPS update target identity changed')
 original=(folder/'compose.json').read_text();model=json.loads(original);validate_compose(model,folder.name)
 had_work_volume='converter-work' in model['volumes'] or owned_converter_work(folder.name)
 expected_web_mounts=['web-data:/data']+(['converter-socket:/run/castlink-converter:ro'] if 'presentation-converter' in model['services'] else [])
 if model['services']['web'].get('volumes')!=expected_web_mounts or model['services']['web'].get('env_file')!=['web.env']:raise ValueError('VPS installation resources changed')
 infrastructure,web_id,old_image=update_resources(folder,model);previous=update_build(folder)
 update_maintenance(folder,old_image,None,'')
 update_no_participants(folder);update_space(folder)
 with tempfile.TemporaryDirectory(prefix='.castlink-update-',dir=folder) as temporary:
  stage=Path(temporary);event(stage='download');download_release(data['releaseUrl'],data['releaseSha256'],stage/'release.tar.gz');release=prepare_release(stage,event)
  # Reuse release validation without generating or writing installation files.
  configuration(data['host'],release,data['installationId'],state)
  if release.get('commit')!=data['releaseCommit'] or not release['commit'].startswith(data['releaseCommitPrefix']) or release.get('distributionRepository') not in ('resokol/castlink','resokol/castlink-releases') or not all(c in release.get('capabilities',[]) for c in ['peer-profile-v1','root-ssh-v1','vps-update-maintenance-v1']):raise ValueError('VPS update release identity changed')
  expected=release.get('version','')+'-'+release['commit'][:12]
  if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.]+)?-[a-f0-9]{12}',expected):raise ValueError('VPS update release identity changed')
  update_release_tags(stage,release)
  try:retention_remember_staging(folder,stage)
  except Exception:event(stage='cleanup',warning='VPS verified-staging receipt unavailable; artifacts preserved')
  if previous==expected and model['services']['web']['image']==release['images']['web']:return {'outcome':'current','installationId':data['installationId'],'origin':data['origin'],'previousBuildId':previous,'targetBuildId':expected,'buildId':expected,'infrastructurePreserved':True}
  event(stage='images',previousBuildId=previous,targetBuildId=expected);update_space(folder,stage/'release.tar.gz')
  if model['services']['web']['image']==release['images']['web']:raise ValueError('VPS update release identity changed')
  docker('load','--input',str(stage/'payload/images.tar.gz'),timeout=600)
  try:retention_track_import(folder,release,model)
  except Exception:event(stage='cleanup',warning='VPS imported-image receipt unavailable; artifacts preserved')
  # IDs are local to the Docker store; bind the transported exact verified tag
  # to its local immutable ID instead of assuming equality with the CI store.
  image=docker('image','inspect',release['images']['web'],'--format','{{.Id}}',timeout=30).strip()
  if not re.fullmatch(r'sha256:[a-f0-9]{64}',image) or docker('image','inspect',image,'--format','{{.Os}}/{{.Architecture}}',timeout=30).strip()!='linux/amd64':raise ValueError('VPS update release identity changed')
  update_migrations(folder,image)
  if docker('image','inspect',model['services']['web']['image'],'--format','{{.Id}}',timeout=30).strip()!=old_image:raise ValueError('VPS installation resources changed')
  docker('run','--rm','--network','none','--read-only','--entrypoint','tar',old_image,'--version',timeout=30)
  if previous==expected and old_image==image:return {'outcome':'current','installationId':data['installationId'],'origin':data['origin'],'previousBuildId':previous,'targetBuildId':expected,'buildId':expected,'infrastructurePreserved':True}
  backup_root=folder/'backups';backup_root.mkdir(mode=0o700,exist_ok=True)
  if backup_root.is_symlink() or backup_root.stat().st_uid!=os.getuid() or backup_root.stat().st_mode&0o777!=0o700:raise ValueError('VPS backup space unavailable')
  backup=backup_root/('web-'+release['commit'][:12]+'-'+secrets.token_hex(4));backup.mkdir(mode=0o700)
  names=['compose.json','web.env','postgres.env','livekit.json','Caddyfile','.castlink-install.json']
  if (folder/'turn-helper-entrypoint.sh').exists():names.append('turn-helper-entrypoint.sh')
  for name in names:
   info=(folder/name).lstat()
   if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid():raise ValueError('VPS installation resources changed')
   private_file(backup/name,(folder/name).read_text())
  record={'installationId':data['installationId'],'fileHashes':{name:file_sha(backup/name) for name in names},'infrastructureIds':infrastructure,'previousBuildId':previous,'previousWebImageId':old_image,'status':'config-ready'}
  update_no_participants(folder);update_unchanged(folder,record,model)
  if (folder/'compose.json').read_text()!=original or update_identity(folder)!=identity:raise ValueError('VPS update target identity changed')
  event(stage='backup');stopped=False;maintenance=False;committed=False;converter_started=False;maintenance_token=secrets.token_hex(16)
  try:
   maintenance=True;update_maintenance(folder,old_image,True,maintenance_token)
   stopped=True;compose(folder,'stop','web',timeout=60)
   update_offline_no_participants(folder,old_image)
   compose(folder,'exec','-T','postgres','pg_dump','-Fc','--no-owner','--no-acl','-U','castlink','castlink',timeout=120,output=backup/'postgres.dump')
   docker('cp',web_id+':/data/.','-',timeout=120,output=backup/'web-data.tar')
   with (backup/'postgres.dump').open('rb') as dump:
    if dump.read(5)!=b'PGDMP':raise ValueError('VPS backup space unavailable')
   with tarfile.open(backup/'web-data.tar','r:') as archive:
    if archive.next() is None:raise ValueError('VPS backup space unavailable')
   record['dataHashes']={name:file_sha(backup/name) for name in ['postgres.dump','web-data.tar']};record['status']='data-ready';private_file(backup/'backup.json',json.dumps(record))
   candidate=copy.deepcopy(model);candidate['services']['web']['image']=image
   candidate['services']['web']['volumes']=['web-data:/data','converter-socket:/run/castlink-converter:ro']
   candidate['services']['presentation-converter']=presentation_converter(image);candidate['volumes']['converter-socket']={};candidate['volumes']['converter-work']={}
   event(stage='update');replace_private(folder,'compose.json',json.dumps(candidate));compose(folder,'config','--quiet',timeout=30)
   converter_started=True
   compose(folder,'up','-d','--no-deps','--pull','never','--no-build','--force-recreate','presentation-converter','web',timeout=90)
   event(stage='ready');update_health(folder,data,expected);update_unchanged(folder,record,model)
   record['status']='updated';replace_private(backup,'backup.json',json.dumps(record))
   # Public writes resume only after
   # verified health and the durable result; no later work can request rollback.
   # From this point, a lost acknowledgement must preserve the healthy new
   # app: public writes may have resumed even if Docker's reply was lost.
   committed=True
   for name in [getattr(signal,'SIGHUP',None),signal.SIGTERM]:
    if name is not None:signal.signal(name,signal.SIG_IGN)
   update_maintenance(folder,image,False,maintenance_token);maintenance=False
   result={'outcome':'updated','installationId':data['installationId'],'origin':data['origin'],'previousBuildId':previous,'targetBuildId':expected,'buildId':expected,'backup':str(backup),'infrastructurePreserved':True}
  except Exception:
   if committed:raise
   if not stopped and maintenance:
    # Creation may have succeeded before its acknowledgement was lost. Only
    # this transaction's marker can be removed; a prior gate is preserved.
    for name in [getattr(signal,'SIGHUP',None),signal.SIGTERM]:
     if name is not None:signal.signal(name,signal.SIG_IGN)
    try:update_maintenance(folder,old_image,False,maintenance_token,allow_missing=True)
    except Exception:raise ValueError('VPS maintenance gate unavailable') from None
   if stopped:
    # Once recovering, allow the bounded recovery commands to finish on hangup.
    for name in [getattr(signal,'SIGHUP',None),signal.SIGTERM]:
     if name is not None:signal.signal(name,signal.SIG_IGN)
    event(stage='rollback',backup=str(backup))
    try:
     if file_sha(backup/'compose.json')!=record['fileHashes']['compose.json'] or docker('image','inspect',model['services']['web']['image'],'--format','{{.Id}}',timeout=30).strip()!=old_image:raise ValueError()
     update_unchanged(folder,record,model)
     compose(folder,'stop','web',timeout=60)
     if converter_started:
      compose(folder,'stop','presentation-converter',timeout=60)
      if 'presentation-converter' not in model['services']:compose(folder,'rm','-f','presentation-converter',timeout=30)
     if record.get('dataHashes'):
      for name,digest in record['dataHashes'].items():
       if file_sha(backup/name)!=digest:raise ValueError()
      # The app stays offline while restoring only this installation's data.
      docker('exec','-i',record['infrastructureIds']['postgres'],'pg_restore','--clean','--if-exists','--no-owner','--no-acl','-U','castlink','-d','castlink',input_file=backup/'postgres.dump',timeout=180)
      volume='type=volume,source='+folder.name+'_web-data,target=/data'
      docker('run','--rm','--network','none','--mount',volume,'--entrypoint','node',old_image,'-e',"const fs=require('node:fs');for(const n of fs.readdirSync('/data'))fs.rmSync('/data/'+n,{recursive:true,force:true})",timeout=120)
      docker('run','--rm','-i','--network','none','--mount',volume,'--entrypoint','tar',old_image,'-xf','-','-C','/data',input_file=backup/'web-data.tar',timeout=180)
     replace_private(folder,'compose.json',original)
     if maintenance:update_maintenance(folder,old_image,False,maintenance_token);maintenance=False
     compose(folder,'up','-d','--no-deps','--pull','never','--no-build','--force-recreate',*(['presentation-converter'] if converter_started and 'presentation-converter' in model['services'] else []),'web',timeout=90)
     update_health(folder,data,previous);update_unchanged(folder,record,model)
     if converter_started and not had_work_volume:remove_new_converter_work(folder.name)
    except Exception:
     event(outcome='rollback-failed',backup=str(backup));raise ValueError('VPS update and web rollback failed; private backup retained') from None
    event(outcome='rolled-back',backup=str(backup));raise ValueError('VPS update failed; previous web restored, data retained') from None
   raise
 return retention_finish(folder,release,model,backup,result)
def main(data):
 if os.geteuid()!=0:raise ValueError('Root SSH login is required')
 action=data.get('action')
 if action=='inspect':return {'installations':discover()}
 if action=='deploy':return deploy(data)
 if action=='update':return update(data)
 if action=='retention':return retention(data)
 if action=='retention-remove':
  installation_id=data.get('installationId','')
  if not UUID.fullmatch(installation_id):raise ValueError('Invalid installation')
  folder=scope('castlink-easy-'+installation_id.replace('-',''))
  with installation_lock(folder):retention_remove_schedule(folder,installation_id)
  return {'outcome':'retention-removed','installationId':installation_id}
 if action=='register':
  installation_id=data['installationId']
  if not UUID.fullmatch(installation_id):raise ValueError('Invalid installation')
  folder=scope('castlink-easy-'+installation_id.replace('-',''))
  return json.loads(compose(folder,'exec','-T','web','node','/app/scripts/server-profile-store.mjs',body=json.dumps({'action':'register','peer':data['peer']}),timeout=30))
 raise ValueError('Unknown provisioning operation')
if __name__=='__main__':
 try:
  payload={'action':sys.argv[1][2:],'installationId':sys.argv[2]} if len(sys.argv)==3 and sys.argv[1] in ['--retention','--retention-remove'] else json.loads(sys.stdin.read(65537));event(result=main(payload))
 except Exception as error:
  # Never reflect subprocess output, input, credentials or arbitrary paths.
  event(error=str(error) if isinstance(error,ValueError) else 'VPS operation failed');sys.exit(1)
