#!/usr/bin/env python3
"""Passive server and existing RTC telemetry observation; no media operations."""
import datetime as dt
import gzip
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time

ROOT = Path('/var/lib/castlink-server/data')
SOURCE = ROOT / 'stats'
DEST = ROOT / 'observation'
DAYS = 14
MIN_FREE = 2 * 1024**3
SERVICES = ('livekit', 'web', 'turn-tls', 'caddy', 'postgres', 'converter')
HOUR = 3600

def append(path, value):
    with path.open('a', encoding='utf-8') as f:
        f.write(json.dumps(value, separators=(',', ':')) + '\n')

def server_sample():
    cpu = Path('/proc/stat').read_text().splitlines()[0].split()[1:]
    mem = dict((line.split(':')[0], int(line.split()[1])) for line in Path('/proc/meminfo').read_text().splitlines() if len(line.split()) >= 2)
    net = {}
    for line in Path('/proc/net/dev').read_text().splitlines()[2:]:
        name, counters = line.split(':', 1)
        values = list(map(int, counters.split()))
        net[name.strip()] = dict(zip(('rxBytes','rxPackets','rxErrors','rxDrops','txBytes','txPackets','txErrors','txDrops'), values[:4]+values[8:12]))
    return dict(at=time.time(), cpuTicks=list(map(int,cpu)), memoryAvailableKiB=mem.get('MemAvailable'), memoryTotalKiB=mem.get('MemTotal'), load=os.getloadavg(), network=net, freeBytes=shutil.disk_usage(DEST).free)

def sync_stats(now):
    cutoff = int(now / HOUR) - DAYS*24
    for room in SOURCE.iterdir():
        if not room.is_dir() or not re.fullmatch('[0-9a-f]{64}',room.name): continue
        target = DEST / 'stats' / room.name
        target.mkdir(parents=True, exist_ok=True)
        for src in room.iterdir():
            match = re.fullmatch(r'(\d+)\.jsonl(\.gz)?', src.name)
            if not match or int(match[1]) < cutoff: continue
            dst = target / src.name
            if match[2]:
                if not dst.exists():
                    tmp = dst.with_suffix('.tmp')
                    shutil.copyfile(src,tmp)
                    with gzip.open(tmp,'rb') as f:
                        while f.read(1024*1024): pass
                    tmp.replace(dst)
                continue
            size = dst.stat().st_size if dst.exists() else 0
            with src.open('rb') as f, dst.open('ab') as out:
                f.seek(size)
                # Copy only complete lines; partial tail is retried.
                while True:
                    line = f.readline(1024*1024)
                    if not line or not line.endswith(b'\n'): break
                    out.write(line)
        # An archived gzip is a complete copy of the raw hour. Remove only its duplicate.
        for raw in target.glob('*.jsonl'):
            gz = raw.with_suffix('.jsonl.gz')
            if gz.exists():
                with gzip.open(gz,'rb') as f:
                    total = sum(len(block) for block in iter(lambda:f.read(1024*1024), b''))
                if total >= raw.stat().st_size: raw.unlink()
        for item in target.iterdir():
            m = re.fullmatch(r'(\d+)\.jsonl(?:\.gz)?',item.name)
            if m and int(m[1]) < cutoff: item.unlink()

def sync_events(now):
    checkpoint = DEST / 'journal-checkpoint'
    try: since = float(checkpoint.read_text())
    except (OSError, ValueError): since = now-3600
    # Journal records may contain sensitive metadata. Keep only fixed event
    # labels and bounded correlation fields, never full messages.
    end = now-1
    if end <= since: return
    result = subprocess.run(['journalctl','--no-pager','-o','json','--since', '@'+str(int(since)), '--until','@'+str(int(end)),
        '-u','castlink-livekit','-u','castlink-web','-u','castlink-turn-tls','-u','castlink-caddy'], capture_output=True,text=True,timeout=20,check=True)
    for line in result.stdout.splitlines():
        try:
            row=json.loads(line); stamp=int(row['__REALTIME_TIMESTAMP'])/1e6
            if stamp <= since: continue
            msg=row.get('MESSAGE','')
            if not isinstance(msg,str): continue
            event=next((v for v in ('participant closing','starting RTC session','resuming RTC session','ICE connection failed','signal connection','hybrid-output.peer-failure','hybrid-output.denied','browser.crash','token.issued','token.issue_failed','TURN','Stopping','Started','Failed') if v in msg),None)
            if not event: continue
            fields={}
            start=msg.find('{')
            if start>=0:
                try: fields=json.loads(msg[start:])
                except ValueError: pass
            safe={}
            for k in ('room','participant','participantID','route','kind','name','reason','sessionDuration','role','connection','ice','phase','local','remote','elapsedMs','wasDirect','status'):
                v=fields.get(k)
                if isinstance(v,(bool,int,float)) or isinstance(v,str) and len(v)<=160 and re.fullmatch(r'[A-Za-z0-9_.: @-]+',v): safe[k]=v
            day=dt.datetime.fromtimestamp(stamp,dt.timezone.utc).strftime('%Y-%m-%d')
            append(DEST / ('events-'+day+'.jsonl'),dict(at=stamp,unit=row.get('_SYSTEMD_UNIT'),event=event,details=safe))
        except (ValueError, KeyError, TypeError): continue
    tmp=checkpoint.with_suffix('.tmp');tmp.write_text(str(int(end)));tmp.replace(checkpoint)

def service_sample():
    result = {}
    for service in SERVICES:
        proc = subprocess.run(['systemctl','show','castlink-'+service+'.service','-p','ActiveState','-p','MainPID','-p','NRestarts'],capture_output=True,text=True,timeout=3)
        result[service] = dict(line.split('=',1) for line in proc.stdout.splitlines() if '=' in line)
    return result

def main():
    os.umask(0o077)
    DEST.mkdir(mode=0o700,parents=True,exist_ok=True)
    last = 0
    while True:
        start = time.monotonic()
        now = time.time()
        day = dt.datetime.fromtimestamp(now,dt.timezone.utc).strftime('%Y-%m-%d')
        try:
            if shutil.disk_usage(DEST).free < MIN_FREE:
                print('observation: insufficient free disk, paused',flush=True)
            else:
                sample = server_sample()
                if start-last >= 60:
                    sample['services'] = service_sample()
                    sync_stats(now)
                    sync_events(now)
                    last = start
                    for old in (*DEST.glob('server-*.jsonl'), *DEST.glob('events-*.jsonl')):
                        if now-old.stat().st_mtime > DAYS*86400: old.unlink()
                append(DEST / ('server-'+day+'.jsonl'),sample)
        except Exception as exc:
            print('observation: '+type(exc).__name__,flush=True)
        time.sleep(max(0.1,5-(time.monotonic()-start)))

if __name__ == '__main__': main()
