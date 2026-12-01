import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
const execute=promisify(execFile),script=process.env.CASTLINK_VPS_TEST_SCRIPT||path.resolve('scripts/server-provision-vps.py');
const harness=String.raw`
import importlib.util,json,tempfile,tarfile,io,os,copy,shutil
from pathlib import Path
s=importlib.util.spec_from_file_location('p',SCRIPT);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
m.os.getuid=getattr(os,'getuid',lambda:0)
if os.name=='nt':
 def fixture_private_file(location,text):
  with location.open('x',encoding='utf-8') as output:output.write(text)
 m.private_file=fixture_private_file
iid='11111111-1111-4111-8111-111111111111';project='castlink-easy-'+iid.replace('-','');images={};versions={};calls=[];containers=[];daemon='engine-one';systemcalls=[]
def image(tag):
 if tag.startswith('sha256:'):return tag
 if tag not in images:raise ValueError('image not present')
 return images[tag]
def docker(*a,**kw):
 calls.append(list(a))
 if a[0]=='info':return daemon
 if a[:2]==('ps','-aq'):return ' '.join(str(n) for n in range(len(containers)))
 if a[0]=='inspect':return json.dumps(containers)
 if a[:2]==('image','inspect'):
  ident=image(a[2])
  if '--format' in a:return ident
  return json.dumps([{'Id':ident,'RepoTags':[t for t,v in images.items() if v==ident]}])
 if a[:2]==('image','rm'):
  assert a[2]=='--no-prune','image removal may prune unreceipted parents'
  del images[a[3]];return ''
 if a[0]=='run':
  assert '--pull' in a and a[a.index('--pull')+1]=='never','backup validation may not fetch missing images'
  if mode=='truncated-dump' and '--file=/dev/null' in a and Path(kw['input_file']).read_bytes()==b'PGDMP-truncated':
   raise ValueError('truncated table data after a valid table of contents')
  return ''
 raise AssertionError(a)
m.docker=docker
with tempfile.TemporaryDirectory() as td:
 root=Path(td)/project;root.mkdir(mode=0o700);units=Path(td)/'units';units.mkdir();m.RETENTION_SYSTEMD_ROOT=units
 def systemrun(arguments,**kw):
  systemcalls.append(arguments);return 'enabled' if arguments[1]=='is-enabled' else 'active'
 m.run=systemrun
 m.scope=lambda name:root
 state={'installationId':iid,'completed':True};(root/'.castlink-install.json').write_text(json.dumps(state))
 def release(letter):
  commit=letter*40;tags={n:'castlink-easy-'+n+':'+commit for n in m.SERVICES}
  version='1.0.'+str(8+ord(letter)-ord('a'))
  for index,tag in enumerate(tags.values()):images[tag]='sha256:'+letter*62+str(index)*2;versions[tag]=version
  return {'version':version,'commit':commit,'images':tags}
 def model(release):return m.configuration('8.8.8.8',release,iid)['compose']
 # configuration's release contract is unchanged.
 def rel(letter):return dict(release(letter),schemaVersion=1)
 old=rel('a');current=model(old);(root/'compose.json').write_text(json.dumps(current))
 def backup(letter,broken=False):
  directory=root/'backups'/('web-'+letter*12+'-12345678');directory.mkdir(parents=True,mode=0o700)
  names=['compose.json','web.env','postgres.env','livekit.json','Caddyfile','.castlink-install.json']
  for name in names:(directory/name).write_text(json.dumps(current) if name=='compose.json' else json.dumps(state) if name=='.castlink-install.json' else 'config')
  (directory/'postgres.dump').write_bytes(b'PGDMP-fixture')
  with tarfile.open(directory/'web-data.tar','w') as archive:
   info=tarfile.TarInfo('state.json');body=b'{}';info.size=len(body);archive.addfile(info,io.BytesIO(body))
  previous_tag=current['services']['web']['image'];previous_commit=previous_tag.split(':')[1]
  record={'installationId':iid,'status':'updated','previousBuildId':versions[previous_tag]+'-'+previous_commit[:12],'fileHashes':{n:m.file_sha(directory/n) for n in names},'dataHashes':{n:m.file_sha(directory/n) for n in ['postgres.dump','web-data.tar']}}
  (directory/'backup.json').write_text(json.dumps(record))
  if broken:(directory/'postgres.dump').write_bytes(b'corrupt')
  return directory
 mode=MODE
 if mode in ['rotation','corrupt','truncated-dump','references','changed-tag','unknown','manual-backup','replaced-backup','legacy-backup','sibling-linux','sibling-windows','sibling-web','sibling-owned','same-id','sibling-linux-three','sibling-windows-three','sibling-owned-three','sibling-linux-staged','sibling-windows-staged','sibling-owned-staged','sibling-linux-future','sibling-windows-future','sibling-owned-future']:
  backups=[]
  for letter in ['b','c','d']:
   new=rel(letter)
   if mode=='same-id':
    for name in ['postgres','livekit','caddy']:images[new['images'][name]]=images[old['images'][name]]
   saved=backup(letter,mode=='corrupt' and letter=='d');backups.append(saved)
   if mode=='truncated-dump' and letter=='d':
    dump=saved/'postgres.dump';dump.write_bytes(b'PGDMP-truncated')
    manifest=saved/'backup.json';metadata=json.loads(manifest.read_text());metadata['dataHashes'][dump.name]=m.file_sha(dump);manifest.write_text(json.dumps(metadata))
   candidate=model(new)
   if mode=='same-id':
    for name in ['postgres','livekit','caddy']:candidate['services'][name]['image']=old['images'][name]
   (root/'compose.json').write_text(json.dumps(candidate))
   m.retention_commit(root,new,current,saved)
   current=candidate
   if letter=='b' and mode=='references':
    containers=[{'Image':images['castlink-easy-web:'+'a'*40],'Config':{'Image':'castlink-easy-web:'+'a'*40},'State':{'Running':False}}]
    sibling=Path(td)/('castlink-easy-'+'2'*32);sibling.mkdir();(sibling/'compose.json').write_text(json.dumps({'services':{'web':{'image':'castlink-easy-livekit:'+'a'*40}}}))
    images['manual:keep']=images['castlink-easy-caddy:'+'a'*40]
   if letter=='b' and mode.startswith('sibling-'):
    sibling=Path(td)/('castlink-easy-'+'2'*32);sibling.mkdir();(sibling/'compose.json').write_text(json.dumps({'services':{'web':{'image':'foreign:current'}}}))
    tag='castlink-easy-web:'+'a'*40;entry={'tag':tag,'id':images[tag]}
    if mode.startswith('sibling-linux'):receipt={'schemaVersion':1,'images':[entry],'successfulReleases':[{'commit':'a'*40,'images':{'web':tag}}]};name='.castlink-image-ownership.json'
    elif mode.startswith(('sibling-windows','sibling-owned')):receipt={'schemaVersion':1,'owner':'castlink-windows-retention-v1','images':[entry],'successfulImageSets':[{'commit':'a'*40,'images':[tag]}]};name='.castlink-retention.json' if mode.startswith('sibling-windows') else '.castlink-owned.json'
    else:receipt={'schemaVersion':1,'daemonId':daemon,'directoryIdentity':[0,0],'current':[],'previous':[entry],'owned':[entry]};name='.castlink-retention.json'
    if mode.endswith(('three','staged','future')):
     native=mode.startswith('sibling-linux');history=[]
     for char,version in [('d','1.0.11'),('c','1.0.10'),('b','1.0.9')]:
      image_tag='castlink-easy-web:'+char*40
      history.append({'version':version,'commit':char*40,'images':{'web':image_tag} if native else [image_tag]})
     receipt['successfulReleases' if native else 'successfulImageSets']=history if mode.endswith('three') else history[:1]
     if mode.endswith('future'):entry['version']='1.0.12'
    (sibling/name).write_text(json.dumps(receipt))
   if letter=='b' and mode=='changed-tag':images['castlink-easy-web:'+'a'*40]='sha256:'+'f'*64
   if letter=='b' and mode=='unknown':
    (root/'manual.tar.gz').write_text('manual');(root/'backups'/'manual').mkdir();(root/'release.tar.gz').write_text('unreceipted')
   if letter=='b' and mode=='manual-backup':
    shutil.copytree(saved,saved.with_name('web-bbbbbbbbbbbb-0badcafe'))
   if letter=='b' and mode=='legacy-backup':
    receipt=root/m.RETENTION_RECEIPT;legacy=json.loads(receipt.read_text())
    legacy.pop('ownedBackups',None);receipt.write_text(json.dumps(legacy))
   if letter=='c' and mode=='replaced-backup':
    previous=backups[0];manual=root/'manual-copy';previous.rename(manual)
    shutil.copytree(manual,previous)
   m.retention_cleanup_locked(root,iid)
  before=copy.deepcopy(images);m.retention_cleanup_locked(root,iid);assert images==before
  print(json.dumps({'tags':sorted(images),'backups':sorted(p.name for p in (root/'backups').iterdir()),'calls':calls,'receipt':json.loads((root/m.RETENTION_RECEIPT).read_text()),'manual':(root/'manual.tar.gz').exists(),'archive':(root/'release.tar.gz').exists()}))
 elif mode in ['restaged-expired','alternating-siblings']:
  for char in 'bcd':
   new=rel(char);saved=backup(char);(root/'compose.json').write_text(json.dumps(model(new)));m.retention_commit(root,new,current,saved);current=model(new)
  record=json.loads((root/m.RETENTION_RECEIPT).read_text())
  if mode=='restaged-expired':
   before=copy.deepcopy(record['successfulVersions']);m.retention_track_import(root,old,current)
   m.retention_cleanup_locked(root,iid)
   assert all(tag in images for tag in old['images'].values()),'same-identity failed reimport lost staging protection'
   assert json.loads((root/m.RETENTION_RECEIPT).read_text())['successfulVersions']==before
  else:
   other='22222222-2222-4222-8222-222222222222';sibling=Path(td)/('castlink-easy-'+other.replace('-',''));sibling.mkdir()
   (sibling/'.castlink-install.json').write_text(json.dumps(dict(installationId=other,completed=True)))
   (sibling/'compose.json').write_text(json.dumps(m.configuration('8.8.4.4',new,other)['compose']))
   record.update(m.retention_identity(sibling,other));(sibling/m.RETENTION_RECEIPT).write_text(json.dumps(record))
   for folder,installation in [(root,iid),(sibling,other),(root,iid)]:m.retention_cleanup_locked(folder,installation)
   assert all(tag not in images for tag in old['images'].values()),'versioned sibling receipts mutually pinned expired images'
  print(json.dumps({'safe':True}))
 elif mode in ['same-version','migration','prerelease','future-provenance','invalid-product-metadata']:
  if mode=='migration':
   prior=rel('b');current=model(prior);(root/'compose.json').write_text(json.dumps(current))
   legacy=dict(m.retention_identity(root,iid),schemaVersion=1,current=m.retention_set(prior['images'].values()),previous=m.retention_set(old['images'].values()),owned=m.retention_set(list(old['images'].values())+list(prior['images'].values())),archives=[])
   (root/m.RETENTION_RECEIPT).write_text(json.dumps(legacy));sequence='cd'
  else:sequence='bcd' if mode in ['prerelease','future-provenance','invalid-product-metadata'] else 'bcde'
  if mode=='prerelease':
   for tag in old['images'].values():versions[tag]='1.0.11-rc.9'
  for char in sequence:
   new=rel(char)
   if mode=='prerelease':
    new['version']={'b':'1.0.11-rc.10','c':'1.0.11','d':'1.0.12'}[char]
    for tag in new['images'].values():versions[tag]=new['version']
   if mode=='same-version' and char=='e':
    new['version']='1.0.11'
    for tag in new['images'].values():versions[tag]=new['version']
   saved=backup(char);(root/'compose.json').write_text(json.dumps(model(new)));m.retention_commit(root,new,current,saved);current=model(new);m.retention_cleanup_locked(root,iid)
  record=json.loads((root/m.RETENTION_RECEIPT).read_text())
  expected=['1.0.12','1.0.11','1.0.11-rc.10'] if mode=='prerelease' else ['1.0.11','1.0.10','1.0.9']
  assert [entry['version'] for entry in record['successfulVersions']]==expected
  if mode=='same-version':
   assert all(not t.endswith('d'*40) for t in images),'superseded same-version build survived'
   assert all(t.endswith(tuple(c*40 for c in 'bce')) for t in images)
   assert all(t['tag'].endswith('c'*40) for t in record['previous']),'legacy previous field must point to previous product version'
  elif mode=='migration':
   assert all(tag in images for tag in old['images'].values()),'unverified legacy version was retired'
   assert len(record['successfulVersions'])==3,'unknown migration evidence consumed a product-version slot'
  elif mode=='future-provenance':
   future=rel('e');m.retention_track_import(root,future);record=json.loads((root/m.RETENTION_RECEIPT).read_text())
   record['imageVersions']+= [dict(entry,version=future['version']) for entry in record['owned'] if entry['tag'] in future['images'].values()]
   (root/m.RETENTION_RECEIPT).write_text(json.dumps(record));m.retention_cleanup_locked(root,iid)
   assert all(tag in images for tag in future['images'].values()),'future owned version was retired'
  elif mode=='invalid-product-metadata':
   for key in ['successfulVersions','imageVersions']:
    broken=copy.deepcopy(record);broken[key][0]['version']='1.0.invalid';(root/m.RETENTION_RECEIPT).write_text(json.dumps(broken))
    before=copy.deepcopy(images)
    try:m.retention_cleanup_locked(root,iid);raise AssertionError('invalid product metadata accepted')
    except ValueError:pass
    assert images==before
  print(json.dumps({'safe':True}))
 elif mode=='failed':
  new=rel('b');saved=backup('b');(root/'compose.json').write_text(json.dumps(model(new)));m.retention_commit(root,new,current,saved)
  before=json.loads((root/m.RETENTION_RECEIPT).read_text());failed=rel('c');m.retention_track_import(root,failed)
  after=json.loads((root/m.RETENTION_RECEIPT).read_text());assert after['current']==before['current'] and after['previous']==before['previous']
  m.retention_cleanup_locked(root,iid);assert all(t in images for t in failed['images'].values())
  assert json.loads((root/m.RETENTION_RECEIPT).read_text()).get('successfulVersions')==before.get('successfulVersions')
  assert all('castlink-easy-'+n+':'+'b'*40 in images for n in m.SERVICES)
  print(json.dumps({'safe':True}))
 elif mode=='schedule-fails':
  m.RETENTION_SOURCE=Path(SCRIPT).read_text();new=rel('b');saved=backup('b');(root/'compose.json').write_text(json.dumps(model(new)))
  m.retention_commit(root,new,current,saved)
  newer=rel('c');saved=backup('c');(root/'compose.json').write_text(json.dumps(model(newer)));m.retention_commit(root,newer,model(new),saved);current=model(newer)
  newest=rel('d');saved=backup('d');(root/'compose.json').write_text(json.dumps(model(newest)))
  m.retention_schedule=lambda *a: (_ for _ in ()).throw(ValueError('scheduler unavailable'))
  result=m.retention_finish(root,newest,current,saved,{'outcome':'updated'})
  assert result['cleanupWarning'] is True
  assert all(not t.endswith('a'*40) for t in images),'scheduler error prevented disk cleanup'
  assert len(list((root/'backups').iterdir()))==1
  print(json.dumps({'safe':True}))
 elif mode=='legacy-archives':
  (root/'payload').mkdir();(root/'payload/images.tar.gz').write_bytes(b'legacy-images')
  old['imageArchiveSha256']=m.file_sha(root/'payload/images.tar.gz');old['distributionRepository']='resokol/castlink-releases'
  (root/'payload/release.json').write_text(json.dumps(old))
  with tarfile.open(root/'release.tar.gz','w:gz') as archive:
   body=(root/'payload/release.json').read_bytes();info=tarfile.TarInfo('payload/release.json');info.size=len(body);archive.addfile(info,io.BytesIO(body))
  new=rel('b');saved=backup('b');(root/'compose.json').write_text(json.dumps(model(new)));m.retention_commit(root,new,current,saved);m.retention_cleanup_locked(root,iid)
  assert not (root/'release.tar.gz').exists() and not (root/'payload/images.tar.gz').exists()
  assert (root/'payload/release.json').exists()
  print(json.dumps({'safe':True}))
 elif mode=='operator-protection':
  for letter in 'bcd':
   new=rel(letter);saved=backup(letter);(root/'compose.json').write_text(json.dumps(model(new)));m.retention_commit(root,new,current,saved);current=model(new)
  sibling=Path(td)/'studiolink';sibling.mkdir();receipt=sibling/'.castlink-production-parent-images.json'
  tag=old['images']['web'];receipt.write_text(json.dumps({'schemaVersion':1,'sharedImages':[{'tag':tag,'id':images[tag]}]}))
  m.retention_cleanup_locked(root,iid);assert tag in images;assert old['images']['caddy'] not in images
  calls.clear();receipt.write_text(json.dumps({'schemaVersion':1,'parents':[]}))
  try:m.retention_cleanup_locked(root,iid);raise AssertionError('operator ownership without protection schema accepted')
  except ValueError:pass
  assert not any(c[:2]==['image','rm'] for c in calls);print(json.dumps({'safe':True}))
 elif mode=='sibling-unknown':
  new=rel('b');saved=backup('b');(root/'compose.json').write_text(json.dumps(model(new)));m.retention_commit(root,new,current,saved)
  sibling=Path(td)/'other';sibling.mkdir();(sibling/'.castlink-retention.json').write_text(json.dumps({'schemaVersion':99,'successfulImageSets':[]}))
  try:m.retention_cleanup_locked(root,iid);raise AssertionError('unknown sibling history accepted')
  except ValueError:pass
  assert not any(c[:2]==['image','rm'] for c in calls);print(json.dumps({'safe':True}))
 elif mode in ['staging','staging-identity']:
  stage=root/'.castlink-update-abcd1234';(stage/'payload').mkdir(parents=True);(stage/'release.tar.gz').write_bytes(b'transport');(stage/'payload/images.tar.gz').write_bytes(b'images')
  m.retention_remember_staging(root,stage)
  if mode=='staging-identity':
   stage.rename(root/'.castlink-update-original');stage.mkdir();(stage/'release.tar.gz').write_bytes(b'transport')
   m.retention_cleanup_locked(root,iid);assert (stage/'release.tar.gz').exists()
  else:
   (stage/'release.tar.gz').write_bytes(b'user-replacement');(stage/'manual.txt').write_text('manual')
   complete=root/'.castlink-update-abcd1235';complete.mkdir();(complete/'release.tar.gz').write_bytes(b'owned');m.retention_remember_staging(root,complete)
   unknown=root/'.castlink-update-unknown1';unknown.mkdir();(unknown/'release.tar.gz').write_bytes(b'unverified')
   m.retention_cleanup_locked(root,iid)
   assert (stage/'release.tar.gz').read_bytes()==b'user-replacement' and (stage/'manual.txt').exists()
   assert not (stage/'payload/images.tar.gz').exists() and not complete.exists() and (unknown/'release.tar.gz').exists()
  print(json.dumps({'safe':True}))
 elif mode=='daemon-inactive':
  m.run=lambda *a,**kw:'inactive'
  try:m.retention({'installationId':iid});raise AssertionError('stopped Docker contacted')
  except ValueError:pass
  assert calls==[];print(json.dumps({'safe':True}))
 elif mode=='resume-identity':
  (root/'payload').mkdir();(root/'payload/release.json').write_text(json.dumps(old))
  m.partial_installation=lambda address:(root,dict(state,completed=False));m.discover=lambda:[];m.ports_available=lambda *a:None
  def verified(folder,observed,data):
   if observed['completed']:raise ValueError('Incomplete installation identity changed')
   return {'state':observed,'compose':current,'files':{'web.env':'','livekit.json':''}}
  m.verified_partial=verified
  m.deploy_locked=lambda *a: (_ for _ in ()).throw(AssertionError('completed scope redeployed from stale pre-lock state'))
  try:m.deploy({'host':'8.8.8.8'});raise AssertionError('completed scope accepted')
  except ValueError:pass
  assert calls==[];print(json.dumps({'safe':True}))
 elif mode=='archives':
  (root/'payload').mkdir();(root/'release.tar.gz').write_bytes(b'owned-release');(root/'payload/images.tar.gz').write_bytes(b'owned-images')
  m.retention_commit(root,old,current)
  (root/'release.tar.gz').write_bytes(b'user-replacement')
  m.retention_cleanup_locked(root,iid)
  assert (root/'release.tar.gz').read_bytes()==b'user-replacement' and not (root/'payload/images.tar.gz').exists()
  print(json.dumps({'safe':True}))
 elif mode=='identity':
  new=rel('b');saved=backup('b');(root/'compose.json').write_text(json.dumps(model(new)));m.retention_commit(root,new,current,saved)
  before=copy.deepcopy(images);daemon='engine-two'
  try:m.retention_cleanup_locked(root,iid);raise AssertionError('changed daemon accepted')
  except ValueError:pass
  daemon='engine-one';state['installationId']='22222222-2222-4222-8222-222222222222';(root/'.castlink-install.json').write_text(json.dumps(state))
  try:m.retention_cleanup_locked(root,iid);raise AssertionError('changed installation accepted')
  except ValueError:pass
  assert images==before;print(json.dumps({'safe':True}))
 elif mode=='schedule':
  m.RETENTION_SOURCE=Path(SCRIPT).read_text();m.retention_schedule(root,iid)
  service=next(units.glob('*.service'));timer=next(units.glob('*.timer'));content=service.read_text();timer_content=timer.read_text();helper=root/'.castlink-retention.py'
  assert helper.read_text()==m.RETENTION_SOURCE
  m.retention_schedule(root,iid);assert service.read_text()==content and timer.read_text()==timer_content
  service.write_text('foreign task')
  try:m.retention_schedule(root,iid);raise AssertionError('foreign scheduler overwritten')
  except ValueError:pass
  assert service.read_text()=='foreign task'
  try:m.retention_remove_schedule(root,iid);raise AssertionError('foreign scheduler removed')
  except ValueError:pass
  service.write_text(content);m.retention_remove_schedule(root,iid);assert not service.exists() and not timer.exists()
  m.retention_remove_schedule(root,iid)
  assert all(command[1] not in ['start','restart'] for command in systemcalls)
  print(json.dumps({'service':content,'timer':timer_content,'helper':str(helper)}))
 elif mode=='lock':
  import fcntl
  lock=os.open(root/'.castlink-update.lock',os.O_WRONLY|os.O_CREAT,0o600);fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  try:
   try:m.retention({'installationId':iid});raise AssertionError('cleanup ignored update lock')
   except ValueError as error:assert 'running' in str(error)
  finally:os.close(lock)
  assert calls==[];print(json.dumps({'safe':True}))
`;
async function run(mode){return JSON.parse((await execute(process.env.CASTLINK_PYTHON||'python3',['-c',harness.replaceAll('SCRIPT',JSON.stringify(script)).replace('MODE',JSON.stringify(mode))],{env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}})).stdout.trim().split('\n').at(-1));}
test('four successful VPS versions retain current plus two earlier product versions and one verified backup',async()=>{const r=await run('rotation');assert.equal(r.tags.length,12);assert.ok(r.tags.every(t=>['b','c','d'].some(c=>t.endsWith(c.repeat(40)))));assert.deepEqual(r.receipt.successfulVersions.map(r=>r.version),['1.0.11','1.0.10','1.0.9']);assert.deepEqual(r.backups,['web-'+ 'd'.repeat(12)+'-12345678']);assert.ok(r.calls.filter(a=>a[0]==='image'&&a[1]==='rm').every(a=>a.length===4&&a[2]==='--no-prune'));});
test('corrupt latest VPS backup keeps the previous verified snapshot',async()=>{const r=await run('corrupt');assert.ok(r.backups.includes('web-'+ 'c'.repeat(12)+'-12345678'));assert.ok(!r.backups.includes('web-'+ 'b'.repeat(12)+'-12345678'));assert.equal(r.receipt.lastCleanup.status,'warning');});
test('a complete dump read is required before a VPS backup can displace the preceding snapshot', async () => {
 const r = await run('truncated-dump');
 assert.deepEqual(r.backups, ['web-cccccccccccc-12345678', 'web-dddddddddddd-12345678']);
 assert.equal(r.receipt.lastCleanup.status, 'warning');
});
test('stopped containers, sibling Compose references and foreign aliases protect image IDs',async()=>{const r=await run('references');for(const name of ['web','livekit','caddy'])assert.ok(r.tags.includes('castlink-easy-'+name+':'+ 'a'.repeat(40)));assert.ok(r.tags.includes('manual:keep'));});
test('retagged VPS image and unknown files are preserved',async()=>{const changed=await run('changed-tag');assert.ok(changed.tags.includes('castlink-easy-web:'+ 'a'.repeat(40)));const r=await run('unknown');assert.equal(r.manual,true);assert.equal(r.archive,true);assert.ok(r.backups.includes('manual'));});
test('VPS rotation preserves a manually copied snapshot with a valid automatic name and manifest', async () => {
 const r = await run('manual-backup');
 assert.deepEqual(r.backups, ['web-bbbbbbbbbbbb-0badcafe', 'web-dddddddddddd-12345678']);
});
test('VPS rotation preserves the replacement of a registered backup directory', async () => {
 const r = await run('replaced-backup');
 assert.deepEqual(r.backups, ['web-bbbbbbbbbbbb-12345678', 'web-dddddddddddd-12345678']);
 assert.equal(r.receipt.lastCleanup.status, 'warning');
});
test('VPS rotation preserves snapshots from old receipts without an ownership identity', async () => {
 const r = await run('legacy-backup');
 assert.deepEqual(r.backups, ['web-bbbbbbbbbbbb-12345678', 'web-dddddddddddd-12345678']);
});
test('VPS cleanup refuses changed daemon or installation identity before deletion',async()=>{assert.equal((await run('identity')).safe,true);});
test('hourly VPS scheduler is scoped, idempotent and preserves foreign task content',{skip:process.platform==='win32'},async()=>{const r=await run('schedule');assert.match(r.timer,/OnCalendar=hourly/);assert.match(r.service,/ExecStart=\/usr\/bin\/python3 .* --retention 11111111-1111-4111-8111-111111111111/);assert.doesNotMatch(r.service,/ssh|docker.*start|systemctl/);});
test('periodic VPS cleanup shares the updater lock and never contacts Docker while locked',{skip:process.platform==='win32'},async()=>{assert.equal((await run('lock')).safe,true);});

test('failed imported release never promotes version history and its uncommitted staging remains protected',async()=>{assert.equal((await run('failed')).safe,true);});
test('same-version VPS rebuild replaces only its product build without consuming earlier version slots',async()=>{assert.equal((await run('same-version')).safe,true);});
test('legacy VPS receipt migration recovers actual previous build version and protects unknown history',async()=>{assert.equal((await run('migration')).safe,true);});
test('VPS semantic ordering keeps rc.10 after rc.9 and below the stable product version',async()=>{assert.equal((await run('prerelease')).safe,true);});
test('future owned VPS version provenance remains protected',async()=>{assert.equal((await run('future-provenance')).safe,true);});
test('malformed VPS product history refuses cleanup before image deletion',async()=>{assert.equal((await run('invalid-product-metadata')).safe,true);});
test('failed retry of an expired successful VPS build clears stale version provenance for the exact loaded identity',async()=>{assert.equal((await run('restaged-expired')).safe,true);});
test('alternating versioned VPS installations retire shared expired images without mutual history pinning',async()=>{assert.equal((await run('alternating-siblings')).safe,true);});
test('only hashed owned transfer archives are removed and changed files survive',async()=>{assert.equal((await run('archives')).safe,true);});

test('scheduler failure remains visible while independent committed disk cleanup completes',async()=>{assert.equal((await run('schedule-fails')).safe,true);});

test('legacy VPS generated transfer archives are adopted only through matching release manifest and hashes',async()=>{assert.equal((await run('legacy-archives')).safe,true);});

test('resumed deployment rechecks durable completion state after acquiring the shared lock',{skip:process.platform==='win32'},async()=>{assert.equal((await run('resume-identity')).safe,true);});

test('sibling rollback histories from Linux, Windows and web receipts protect previous image IDs',async()=>{for(const mode of ['sibling-linux','sibling-windows','sibling-web','sibling-owned']){const r=await run(mode);assert.ok(r.tags.includes('castlink-easy-web:'+ 'a'.repeat(40)),mode);}});
test('unknown sibling retention metadata prevents deletion',async()=>{assert.equal((await run('sibling-unknown')).safe,true);});
test('operator retention protects a shared VPS image without a container and old operator receipts defer cleanup',async()=>{assert.equal((await run('operator-protection')).safe,true);});
test('three-version sibling Linux and legacy receipts protect history without blocking VPS cleanup',async()=>{for(const kind of ['linux','windows','owned']){const r=await run('sibling-'+kind+'-three');assert.ok(r.tags.includes('castlink-easy-web:'+ 'a'.repeat(40)),kind);assert.ok(r.calls.some(c=>c[0]==='image'&&c[1]==='rm'),'unprotected obsolete images still retire');}});
test('unversioned and future staged sibling loads protect image IDs before containers exist',async()=>{for(const kind of ['linux','windows','owned'])for(const state of ['staged','future']){const r=await run('sibling-'+kind+'-'+state);assert.ok(r.tags.includes('castlink-easy-web:'+ 'a'.repeat(40)),kind+' '+state);}});
test('inactive Docker is never contacted or socket-activated by periodic VPS cleanup',{skip:process.platform==='win32'},async()=>{assert.equal((await run('daemon-inactive')).safe,true);});

test('same-ID infrastructure aliases retain three product sets and exact configured tags',async()=>{const r=await run('same-id');for(const n of ['postgres','livekit','caddy']){assert.ok(r.tags.includes('castlink-easy-'+n+':'+ 'a'.repeat(40)));assert.ok(r.tags.includes('castlink-easy-'+n+':'+ 'b'.repeat(40)));}assert.equal(r.tags.length,15);});
test('verified abandoned VPS staging removes only unchanged receipted files',async()=>{assert.equal((await run('staging')).safe,true);});
test('replacement staging directory identity prevents deletion',async()=>{assert.equal((await run('staging-identity')).safe,true);});
