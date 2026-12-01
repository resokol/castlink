#!/usr/bin/env python3
"""Standalone CastLink Linux package installer. Python 3 standard library only."""
import argparse
from contextlib import contextmanager
from datetime import datetime
import getpass
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid
import warnings
from urllib.parse import urlsplit, parse_qs
from urllib.request import Request, build_opener, HTTPRedirectHandler

STATE = '.castlink-install.json'
OWNER = 'castlink-linux-compose-v1'
RELEASE_API = 'https://api.github.com/repos/resokol/castlink/releases'
RELEASE_APIS = (RELEASE_API, 'https://api.github.com/repos/resokol/castlink-releases/releases')
RELEASE_DOWNLOAD = 'https://github.com/resokol/castlink/releases/download/'
RELEASE_DOWNLOADS = (RELEASE_DOWNLOAD, 'https://github.com/resokol/castlink-releases/releases/download/')
UPDATE_PREFS = '.castlink-updates.json'
IMAGE_RECEIPT = '.castlink-image-ownership.json'
STAGING_RECEIPT = '.castlink-staging.json'
UPDATE_JOURNAL = '.castlink-update-journal.json'
UPDATE_LASTGOOD = '.castlink-last-good.json'
OPERATOR_IMAGE_RECEIPT = '.castlink-production-parent-images.json'
OPERATOR_DEFAULT_ROOTS = (Path('/opt/studiolink'), Path('/opt/studiolink-production'))
RUNTIME_FILES = ('postgres.env', 'web.env', 'livekit.json', 'Caddyfile', 'compose.json')
IMAGE_TAG = re.compile(r'^castlink-easy-(web|postgres|livekit|caddy|turntls):[a-f0-9]{40}$')
OWNED_IMAGE_STAGES = {'web-builder', 'web-runtime', 'turntls-builder', 'turntls-runtime'}
UPDATE_TEXT = {
 'ru': {'available':'Вышла новая версия сервера', 'current':'Текущая версия', 'choice':'Обновить? [y — обновить / Enter — остаться / off — не проверять автоматически]: ', 'offline':'Не удалось проверить обновления. Текущая версия продолжает работать.', 'latest':'Новых версий сервера нет.', 'manual':'Ручная проверка: check-updates. Обновление: update.', 'cleanup':'Сервер обновлён, но часть временных файлов или прежних образов сохранена; очистка повторится при следующем запуске.'},
 'en': {'available':'A new server version is available', 'current':'Current version', 'choice':'Update? [y — update / Enter — stay / off — disable automatic checks]: ', 'offline':'Could not check for updates. The current version continues to work.', 'latest':'No new server version is available.', 'manual':'Manual check: check-updates. Install: update.', 'cleanup':'The server is ready, but some temporary files or old images were retained; cleanup will retry on the next start.'},
 'zh-CN': {'available':'服务器有新版本', 'current':'当前版本', 'choice':'更新？[y — 更新 / Enter — 保持当前版本 / off — 禁用自动检查]：', 'offline':'无法检查更新，当前版本继续运行。', 'latest':'服务器已是最新版本。', 'manual':'手动检查：check-updates。安装：update。', 'cleanup':'服务器已就绪，但部分临时文件或旧镜像被保留；下次启动时将重试清理。'}
}
LANG = {
 'ru': {'ready': 'Готово', 'error': 'Ошибка', 'mode': 'Настройка: quick (быстрая HTTPS) / advanced (расширенная)', 'origin': 'Внешний адрес с https:// или http://', 'media': 'IPv4 сервера для медиа (отдельно от адреса сайта)', 'tls': 'Публичный HTTPS сертификат? yes/no (no = локальный сертификат)', 'network': 'Режим https / http / proxy', 'trust': 'IPv4/CIDR доверенных прокси через запятую (адрес, видимый Caddy)', 'http': 'HTTP: браузер может запретить камеру/микрофон вне localhost. Рекомендуется HTTPS.', 'proxy': 'Прокси: внешний HTTPS обязателен; перенаправь Host и WebSocket на выбранный HTTP listener. Разреши доступ к нему только своему прокси и укажи его адрес доверия.', 'stop': 'Перед обновлением заверши эфиры. Обновление перезапускает службы; автоматического отката данных нет.', 'backup': 'Резервная копия', 'installed': 'Установка уже существует; сохранённые настройки оставлены без изменений.'},
 'en': {'ready': 'Ready', 'error': 'Error', 'mode': 'Setup: quick (HTTPS) / advanced', 'origin': 'Public origin including https:// or http://', 'media': 'Server media IPv4 (separate from the website address)', 'tls': 'Public HTTPS certificate? yes/no (no = local certificate)', 'network': 'Mode https / http / proxy', 'trust': 'Trusted proxy IPv4/CIDRs, comma separated (address seen by Caddy)', 'http': 'HTTP: browsers may block camera/microphone outside localhost. HTTPS is recommended.', 'proxy': 'Proxy: external HTTPS is required; forward Host and WebSocket to the chosen HTTP listener. Restrict listener access to your proxy and trust only its address.', 'stop': 'End live sessions before updating. Updates restart services; there is no automatic data rollback.', 'backup': 'Backup', 'installed': 'Installation exists; saved settings were preserved.'},
 'zh-CN': {'ready': '就绪', 'error': '错误', 'mode': '设置：quick（快速 HTTPS）/ advanced（高级）', 'origin': '外部地址，包含 https:// 或 http://', 'media': '服务器媒体 IPv4（与网站地址分开）', 'tls': '使用公共 HTTPS 证书？yes/no（no = 本地证书）', 'network': '模式 https / http / proxy', 'trust': '受信任代理 IPv4/CIDR，以逗号分隔（Caddy 看到的地址）', 'http': 'HTTP：浏览器可能禁止 localhost 以外的摄像头和麦克风。建议使用 HTTPS。', 'proxy': '代理：外部必须使用 HTTPS；将 Host 和 WebSocket 转发到所选 HTTP 监听端口。仅允许自己的代理访问，并只信任其地址。', 'stop': '更新前请结束直播。更新会重启服务，不会自动回滚数据。', 'backup': '备份', 'installed': '安装已存在，保留已保存的设置。'}
}

CREATION_TEXT = {
 'ru': {'password':'Пароль создания комнат (8–256 символов): ', 'confirm':'Повторите пароль создания комнат: ',
        'invalid':'Пароль создания комнат: 8–256 символов, без CR/LF/NUL и пустого значения.',
        'mismatch':'Пароли создания комнат не совпадают. Настройки не изменены.',
        'input':'Невозможно безопасно прочитать пароль. Используйте терминал или --room-creation-password-file с UTF-8 паролем без завершающего перевода строки.',
        'configured':'Пароль создания комнат уже настроен и не изменён. Для смены используйте вкладку студии «Создание комнат».',
        'created':'Пароль создания комнат настроен. Обновите страницу в браузере; службы не перезапускались.'},
 'en': {'password':'Room creation password (8-256 characters): ', 'confirm':'Confirm room creation password: ',
        'invalid':'Room creation password must contain 8-256 characters, with no CR, LF, NUL or blank value.',
        'mismatch':'Room creation passwords do not match. Settings were not changed.',
        'input':'Cannot read the password securely. Use a terminal or --room-creation-password-file with a UTF-8 password and no trailing newline.',
        'configured':'Room creation password is already configured and was preserved. Change it in the studio Room creation tab.',
        'created':'Room creation password configured. Reload the browser page; services were not restarted.'},
 'zh-CN': {'password':'创建房间密码（8–256 个字符）：', 'confirm':'再次输入创建房间密码：',
        'invalid':'创建房间密码必须为 8–256 个字符，不能全为空白，不能包含 CR、LF 或 NUL。',
        'mismatch':'两次密码不一致。设置未更改。',
        'input':'无法安全读取密码。请使用终端或 --room-creation-password-file，文件须为 UTF-8，末尾不能换行。',
        'configured':'创建房间密码已设置，保持不变。请在工作室的“创建房间”页中修改。',
        'created':'创建房间密码已设置。请刷新浏览器页面；服务未重启。'}
}

RECOVERY_TEXT = {
 'ru': {'prompt':'Код восстановления с работающего сервера (ввод скрыт): ', 'input':'Введите код скрыто в терминале или используйте приватный UTF-8 файл --recovery-code-file.', 'retry':'Связь не восстановлена. Проверьте адрес и доступность серверов; повторите тот же код до истечения срока или получите новый код.', 'ready':'Связь восстановлена. Службы не перезапускались.'},
 'en': {'prompt':'Recovery code from the surviving server (hidden input): ', 'input':'Enter the code in a terminal with hidden input or use a private UTF-8 --recovery-code-file.', 'retry':'Connection was not restored. Check both servers and retry the same code before it expires, or issue a new code.', 'ready':'Connection restored. Services were not restarted.'},
 'zh-CN': {'prompt':'输入仍在运行的服务器提供的恢复码（隐藏输入）：', 'input':'请在终端中隐藏输入恢复码，或使用私有 UTF-8 文件 --recovery-code-file。', 'retry':'连接未恢复。请检查两台服务器，并在恢复码过期前使用同一码重试，或获取新码。', 'ready':'连接已恢复，服务未重启。'}
}


def read_recovery_code(source, lang):
    try:
        if source:
            fd = os.open(source, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
            with os.fdopen(fd, 'rb') as handle:
                info = os.fstat(handle.fileno())
                if Path(source).is_symlink() or not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or (hasattr(os, 'geteuid') and info.st_uid != os.geteuid()):
                    raise ValueError('private file required')
                raw = handle.read(65537)
                if len(raw) > 65536: raise ValueError('oversized code')
                code = raw.decode('utf-8').strip()
        else:
            with warnings.catch_warnings():
                warnings.simplefilter('error', getpass.GetPassWarning)
                code = getpass.getpass(RECOVERY_TEXT[lang]['prompt']).strip()
        if not code or len(code.encode('utf-8')) > 65536 or any(c in code for c in '\r\n\0'):
            raise ValueError('invalid code')
        return code
    except (ValueError, OSError, EOFError, getpass.GetPassWarning):
        raise ValueError(RECOVERY_TEXT[lang]['input']) from None


def recover_connection(folder, state, source, lang):
    try:
        with installation_lock(folder):
            require_no_pending_update(folder)
            state = load_state(folder)
            if not state.get('completed'): raise ValueError('existing running installation required')
            code = read_recovery_code(source, lang)
            try:
                result = json.loads(compose(folder, state, ['exec', '-T', 'web', 'node', '/app/scripts/server-recovery-client.mjs'], stdin=json.dumps({'action':'recover', 'code':code}), timeout=75))
            finally:
                code = None
            if result.get('ok') is not True or not isinstance(result.get('profile'), dict): raise ValueError('recovery acknowledgement missing')
    except (ValueError, OSError, KeyError, TypeError):
        raise ValueError(RECOVERY_TEXT[lang]['retry']) from None
    print(RECOVERY_TEXT[lang]['ready'])


def read_creation_password_hash(source, lang):
    text = CREATION_TEXT[lang]
    try:
        if source:
            with Path(source).open('rb') as handle: raw = handle.read(1025)
            if len(raw) > 1024: raise ValueError(text['invalid'])
            password = raw.decode('utf-8')
        else:
            # Never fall back to echoed stdin when no controlling terminal exists.
            with warnings.catch_warnings():
                warnings.simplefilter('error', getpass.GetPassWarning)
                password = getpass.getpass(text['password'])
                repeated = getpass.getpass(text['confirm'])
            if password != repeated: raise ValueError(text['mismatch'])
        length = len(password.encode('utf-16-le')) // 2
        if not 8 <= length <= 256 or not password.strip() or any(c in password for c in '\r\n\0'):
            raise ValueError(text['invalid'])
        return hashlib.sha256(password.encode('utf-8')).hexdigest()
    except (OSError, UnicodeError, EOFError, getpass.GetPassWarning):
        raise ValueError(text['input']) from None


def preserve_creation_password_hash(folder, state):
    """Import a prior manual bootstrap hash before generated env is replaced."""
    saved = state.get('roomCreationPasswordHash')
    if saved is not None and (not isinstance(saved, str) or not re.fullmatch(r'[a-f0-9]{64}', saved)):
        raise ValueError('Invalid saved room creation password hash; existing configuration was not changed')
    try: lines = (folder / 'web.env').read_text(encoding='utf-8').splitlines()
    except FileNotFoundError: return saved
    hashes = [line[len('ROOM_CREATION_PASSWORD_SHA256='):] for line in lines if line.startswith('ROOM_CREATION_PASSWORD_SHA256=')]
    if len(hashes) > 1 or hashes and hashes[0] and not re.fullmatch(r'[a-fA-F0-9]{64}', hashes[0]):
        raise ValueError('Invalid or ambiguous room creation password configuration; existing configuration was not changed')
    existing = hashes[0].lower() if hashes else ''
    if saved and existing and saved != existing:
        raise ValueError('Saved room creation password hashes do not match; existing configuration was not changed')
    if not existing and any(line.startswith('ROOM_CREATION_PASSWORD=') and line[len('ROOM_CREATION_PASSWORD='):] for line in lines):
        raise ValueError('Manual room creation password configured; convert it to ROOM_CREATION_PASSWORD_SHA256 before rendering')
    if not saved and existing:
        state['roomCreationPasswordHash'] = existing
        write_private(folder / STATE, state)
    return saved or existing or None


def write_private(path, data):
    """Replace atomically without exposing a newly created file to other users."""
    path = Path(path)
    tmp = path.with_name(path.name + '.tmp-' + secrets.token_hex(6))
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as handle:
            handle.write(data if isinstance(data, str) else json.dumps(data, indent=2) + '\n')
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
        os.chmod(path, 0o600)
        sync_directory(path.parent)
    finally:
        if tmp.exists(): tmp.unlink()


def sync_directory(folder):
    if os.name != 'posix': return
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)


def require_no_pending_update(folder):
    path = folder / UPDATE_JOURNAL
    if path.exists() or path.is_symlink():
        raise ValueError('Pending update: use resume-update or rollback-update; configuration and cleanup were not changed')


def preserved_environment(folder):
    """Validate one unambiguous backend without interpreting secret ENV values."""
    path = folder / 'web.env'
    if not path.exists() and not path.is_symlink(): return None, ''
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 1024 * 1024:
        raise ValueError('Existing environment is not a bounded regular file')
    text = path.read_bytes().decode('utf-8')
    values = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith('#'): continue
        key = stripped.split('=', 1)[0].strip()
        if key == 'CASTLINK_STORAGE_BACKEND' or key.startswith('export CASTLINK_STORAGE_BACKEND'):
            if not line.startswith('CASTLINK_STORAGE_BACKEND=') or '\x00' in line:
                raise ValueError('Ambiguous storage backend environment')
            values.append(line.split('=', 1)[1])
    if len(values) > 1: raise ValueError('Duplicate storage backend environment')
    raw = values[0] if values else ''
    if (raw or 'json').strip().lower() not in ('json', 'postgres'):
        raise ValueError('Unsupported storage backend environment')
    return text, raw


def ipv4(value):
    try: return ipaddress.IPv4Address(value)
    except (ValueError, TypeError): raise ValueError('IPv4 address required') from None


def version_key(value):
    match = re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?', value or '')
    if not match: return None
    parts = match[4].split('.') if match[4] else []
    if any(not p or (p.isdigit() and len(p) > 1 and p.startswith('0')) for p in parts): return None
    return (*map(int, match.group(1, 2, 3)), not bool(parts), tuple((0, int(p)) if p.isdigit() else (1, p) for p in parts))


class ReleaseRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlsplit(newurl)
        if parsed.scheme != 'https' or parsed.hostname not in ('github.com', 'api.github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com') or parsed.username or parsed.password:
            raise ValueError('Unexpected release download redirect')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def release_response(url):
    asset_url = re.fullmatch(r'https://github\.com/resokol/(?:castlink-releases|castlink)/releases/download/linux-v[0-9A-Za-z.-]+-[a-f0-9]{12}/(?:CastLink-Linux\.tar\.gz|SHA256SUMS|manifest\.json|CastLink-Provisioning\.json|CastLink-ThirdParty(?:-Office)?-Sources\.tar\.gz)', url)
    if not (any(url.startswith(api + '?') for api in RELEASE_APIS) or asset_url):
        raise ValueError('Invalid release URL')
    return build_opener(ReleaseRedirect()).open(Request(url, headers={'User-Agent': 'CastLink-Linux', 'Accept': 'application/vnd.github+json'}), timeout=15)


def release_json(url):
    with release_response(url) as response:
        body = response.read(4 * 1024 * 1024 + 1)
    if len(body) > 4 * 1024 * 1024: raise ValueError('Release list is too large')
    records = json.loads(body)
    if not isinstance(records, list): raise ValueError('Invalid release list')
    return records


def release_timestamp(record):
    try: return datetime.fromisoformat(record['published_at'].replace('Z', '+00:00')).timestamp()
    except (ValueError, TypeError, KeyError): return 0


def check_updates(current):
    candidates = []
    for page in range(1, 11):
        records = release_json(RELEASE_API + f'?per_page=100&page={page}')
        for record in records:
            if not isinstance(record, dict) or record.get('draft') or not release_timestamp(record): continue
            match = re.fullmatch(r'linux-v(.+)-([a-f0-9]{12})', record.get('tag_name', ''))
            if not match or not version_key(match[1]): continue
            required = ('CastLink-Linux.tar.gz', 'SHA256SUMS', 'manifest.json', 'CastLink-Provisioning.json', 'CastLink-ThirdParty-Sources.tar.gz', 'CastLink-ThirdParty-Office-Sources.tar.gz')
            if not isinstance(record.get('assets'), list): continue
            if any(len([a for a in record['assets'] if isinstance(a, dict) and a.get('name') == name and a.get('state') == 'uploaded' and type(a.get('size')) is int and a['size'] > 0 and a.get('browser_download_url') in tuple(base + record['tag_name'] + '/' + name for base in RELEASE_DOWNLOADS)]) != 1 for name in required): continue
            candidates.append({**record, 'version': match[1], 'commitPrefix': match[2]})
        if len(records) < 100: break
    candidates.sort(key=lambda r: (version_key(r['version']), release_timestamp(r)), reverse=True)
    if not candidates: return None
    candidate = candidates[0]
    if candidate['commitPrefix'] == current.get('commit', '')[:12]: return None
    old_version = version_key(current.get('version'))
    new_version = version_key(candidate['version'])
    if old_version and new_version < old_version: return None
    if old_version == new_version:
        existing = next((r for r in candidates if r['commitPrefix'] == current.get('commit', '')[:12]), None)
        if not existing or release_timestamp(candidate) <= release_timestamp(existing): return None
    return candidate


def update_preferences(folder):
    try:
        value = json.loads((folder / UPDATE_PREFS).read_text(encoding='utf-8'))
        if value.get('schemaVersion') != 1 or type(value.get('autoCheck')) is not bool: raise ValueError('Invalid update preferences')
        return value
    except FileNotFoundError: return {'schemaVersion': 1, 'autoCheck': True}


def set_update_preferences(folder, enabled):
    write_private(folder / UPDATE_PREFS, {'schemaVersion': 1, 'autoCheck': enabled})


def offer_update(folder, state, lang):
    if not sys.stdin.isatty() or not update_preferences(folder)['autoCheck']: return None
    text = UPDATE_TEXT[lang]
    try: candidate = check_updates(state['release'])
    except (ValueError, OSError): print(text['offline']); return None
    if not candidate: return None
    print(f"{text['available']}: {candidate['version']} ({candidate['commitPrefix']}). {text['current']}: {state['release'].get('version', '')} ({state['release'].get('commit', '')[:12]})")
    try: answer = input(text['choice']).strip().lower()
    except (EOFError, KeyboardInterrupt): return None
    if answer == 'off': set_update_preferences(folder, False)
    return candidate if answer in ('y', 'yes', 'да', 'д', '是') else None


def download_asset(candidate, name, destination, limit):
    asset = next(a for a in candidate['assets'] if a['name'] == name)
    if asset['size'] > limit: raise ValueError('Release asset exceeds its size limit')
    if shutil.disk_usage(destination.parent).free < asset['size'] + 64 * 1024 * 1024: raise ValueError('Not enough free disk space for the update')
    size = 0
    with release_response(asset['browser_download_url']) as response, destination.open('xb') as out:
        os.chmod(destination, 0o600)
        deadline = time.monotonic() + 1800
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk: break
            size += len(chunk)
            if size > asset['size'] or size > limit or time.monotonic() > deadline: raise ValueError('Release download exceeded its size or time limit')
            out.write(chunk)
    if size != asset['size']: raise ValueError('Release download is incomplete')


def extract_update(archive, target):
    with tarfile.open(archive, 'r:gz') as tar:
        members = tar.getmembers()
        if len(members) > 50000: raise ValueError('Too many package files')
        total = 0
        names = set()
        for member in members:
            name = member.name.rstrip('/')
            if not name or name in names or '\\' in name or member.issym() or member.islnk() or not (member.isfile() or member.isdir()): raise ValueError('Unsafe package archive')
            safe_member(target, name)
            names.add(name); total += member.size
        if total > 8 * 1024 ** 3 or shutil.disk_usage(target).free < total + 64 * 1024 * 1024: raise ValueError('Not enough free disk space for the unpacked update')
        for member in members:
            location = safe_member(target, member.name.rstrip('/'))
            if member.isdir(): location.mkdir(parents=True, exist_ok=True, mode=0o700)
            else:
                location.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                with tar.extractfile(member) as source, location.open('xb') as output: shutil.copyfileobj(source, output)
                os.chmod(location, 0o600)


@contextmanager
def downloaded_update(folder, candidate):
    with tempfile.TemporaryDirectory(prefix='.castlink-update-', dir=folder) as directory:
        root = Path(directory); archive = root / 'CastLink-Linux.tar.gz'; sums = root / 'SHA256SUMS'
        download_asset(candidate, 'SHA256SUMS', sums, 128 * 1024)
        checks = re.findall(r'^([a-f0-9]{64})  CastLink-Linux\.tar\.gz$', sums.read_text(encoding='utf-8'), re.MULTILINE)
        if len(checks) != 1: raise ValueError('Missing Linux package checksum')
        download_asset(candidate, 'CastLink-Linux.tar.gz', archive, 4 * 1024 ** 3)
        if digest(archive) != checks[0]: raise ValueError('Linux package checksum mismatch')
        package = root / 'package'; package.mkdir(mode=0o700)
        extract_update(archive, package)
        release = verify_package(package)
        if release.get('track') != 'linux' or release.get('version') != candidate['version'] or release['commit'][:12] != candidate['commitPrefix']:
            raise ValueError('Downloaded package does not match the selected Linux release')
        if (folder / STATE).exists(): remember_staging(root, load_state(folder))
        yield package, release


def image_receipt(folder):
    try:
        receipt = json.loads((folder / IMAGE_RECEIPT).read_text(encoding='utf-8'))
        if not isinstance(receipt, dict) or receipt.get('schemaVersion') != 1 or not isinstance(receipt.get('images'), list): raise ValueError('Invalid image ownership receipt')
        for entry in receipt['images']:
            if not isinstance(entry, dict) or not isinstance(entry.get('tag'), str) or not isinstance(entry.get('id'), str) or not IMAGE_TAG.fullmatch(entry.get('tag', '')) or not re.fullmatch(r'sha256:[a-f0-9]{64}', entry.get('id', '')): raise ValueError('Invalid image ownership entry')
        parents = receipt.setdefault('parents', [])
        if not isinstance(parents, list): raise ValueError('Invalid parent image ownership receipt')
        for entry in parents:
            if not isinstance(entry, dict) or not isinstance(entry.get('id'), str) or not isinstance(entry.get('source'), str) or not re.fullmatch(r'sha256:[a-f0-9]{64}', entry.get('id', '')) or not re.fullmatch(r'[a-f0-9]{40}', entry.get('source', '')) or entry.get('stage') not in OWNED_IMAGE_STAGES:
                raise ValueError('Invalid parent image ownership entry')
        history = receipt.setdefault('successfulReleases', [])
        if not isinstance(history, list): raise ValueError('Invalid successful image history')
        for release in history:
            if not isinstance(release, dict) or not isinstance(release.get('commit'), str) or not re.fullmatch(r'[a-f0-9]{40}', release.get('commit', '')) or not isinstance(release.get('images'), dict) or any(not isinstance(tag, str) or not IMAGE_TAG.fullmatch(tag) for tag in release['images'].values()):
                raise ValueError('Invalid successful image set')
            if 'version' in release and (not isinstance(release['version'], str) or not version_key(release['version'])): raise ValueError('Invalid successful product version')
        for entry in receipt['images']:
            if 'version' in entry and (not isinstance(entry['version'], str) or not version_key(entry['version'])): raise ValueError('Invalid owned image product version')
        return receipt
    except FileNotFoundError: return {'schemaVersion': 1, 'images': [], 'parents': [], 'successfulReleases': []}


def image_info(reference):
    info = json.loads(docker(['image', 'inspect', reference, '--format', '{{json .}}']))
    if not isinstance(info, dict) or not re.fullmatch(r'sha256:[a-f0-9]{64}', info.get('Id', '')): raise ValueError('Invalid Docker image identity')
    if reference.startswith('sha256:') and info['Id'] != reference: raise ValueError('Docker image identity changed')
    parent = info.get('Parent', '')
    if not isinstance(parent, str) or (parent and not re.fullmatch(r'sha256:[a-f0-9]{64}', parent)): raise ValueError('Invalid Docker parent identity')
    return info


def parent_marker(info):
    config = info.get('Config') or {}
    if not isinstance(config, dict): return None
    labels = config.get('Labels') or {}
    if not isinstance(labels, dict) or labels.get('ru.castlink.image.owner') != 'castlink' or labels.get('ru.castlink.image.ownership') != 'castlink-build-v1': return None
    source, stage = labels.get('ru.castlink.image.source', ''), labels.get('ru.castlink.image.stage')
    if not re.fullmatch(r'[a-f0-9]{40}', source) or stage not in OWNED_IMAGE_STAGES: return None
    return {'id': info['Id'], 'source': source, 'stage': stage}


def image_chain(reference, cache):
    chain, seen = [], set()
    while reference:
        info = cache.get(reference)
        if info is None:
            info = image_info(reference); cache[reference] = info; cache[info['Id']] = info
        if info['Id'] in seen or len(chain) >= 256: raise ValueError('Invalid Docker image ancestry')
        seen.add(info['Id']); chain.append(info); reference = info.get('Parent', '')
    return chain


def parent_protection(current):
    cache, protected, roots, current_ids = {}, set(), [], set()
    references = list(current)
    for container in docker(['ps', '-aq']).split():
        identity = docker(['inspect', container, '--format', '{{.Image}}']).strip()
        if not re.fullmatch(r'sha256:[a-f0-9]{64}', identity): raise ValueError('Invalid container image identity')
        references.append(identity)
    for index, reference in enumerate(references):
        chain = image_chain(reference, cache)
        protected.update(info['Id'] for info in chain)
        roots.append(chain[0])
        if index < len(current): current_ids.add(chain[0]['Id'])
    return protected, roots, current_ids


def image_layers(info):
    rootfs = info.get('RootFS') or {}
    if not isinstance(rootfs, dict): return None
    layers = rootfs.get('Layers')
    if not isinstance(layers, list) or any(not isinstance(layer, str) or not re.fullmatch(r'sha256:[a-f0-9]{64}', layer) for layer in layers): return None
    return layers


def cleanup_parent_images(receipt, protection):
    protected, roots, _ = protection
    present = set(docker(['image', 'ls', '-aq', '--no-trunc']).split())
    if any(not re.fullmatch(r'sha256:[a-f0-9]{64}', identity) for identity in present): raise ValueError('Invalid Docker image inventory')
    kept = []
    for entry in receipt['parents']:
        if entry['id'] not in present: continue
        info = image_info(entry['id'])
        # Ancestry only protects. Ownership requires both the receipt and labels.
        if (parent_marker(info) != entry or info['Id'] in protected
                or any(key not in info or (info[key] is not None and (not isinstance(info[key], list) or info[key])) for key in ['RepoTags', 'RepoDigests'])):
            kept.append(entry); continue
        layers = image_layers(info)
        # BuildKit/containerd can omit Parent. Layer-prefix overlap is a reason
        # to retain an image, never a reason to register or delete one.
        if roots and (layers is None or any(image_layers(root) is None or image_layers(root)[:len(layers)] == layers for root in roots)):
            kept.append(entry); continue
        docker(['image', 'rm', '--no-prune', entry['id']])
    receipt['parents'] = kept


def remember_images(folder, release):
    receipt = image_receipt(folder)
    cache = {}
    for tag in release['images'].values():
        if not IMAGE_TAG.fullmatch(tag): raise ValueError('Unexpected CastLink image tag')
        identity = docker(['image', 'inspect', tag, '--format', '{{.Id}}']).strip()
        if not re.fullmatch(r'sha256:[a-f0-9]{64}', identity): raise ValueError('Invalid loaded image identity')
        receipt['images'] = [item for item in receipt['images'] if item['tag'] != tag] + [{'tag': tag, 'id': identity}]
        chain = image_chain(tag, cache)
        if chain[0]['Id'] != identity: raise ValueError('Image identity changed during parent registration')
        for parent in chain[1:]:
            marker = parent_marker(parent)
            if marker and marker['source'] == release.get('commit'):
                receipt['parents'] = [item for item in receipt['parents'] if item['id'] != marker['id']] + [marker]
    write_private(folder / IMAGE_RECEIPT, receipt)


def web_retained_images(record):
    """Sibling evidence adds protection; known expired ownership adds none."""
    def entries(value):
        if not isinstance(value, list): raise ValueError('Invalid sibling web image inventory')
        for item in value:
            if (not isinstance(item, dict) or not isinstance(item.get('tag'), str) or not IMAGE_TAG.fullmatch(item['tag'])
                    or not isinstance(item.get('id'), str) or not re.fullmatch(r'sha256:[a-f0-9]{64}', item['id'])):
                raise ValueError('Invalid sibling web image identity')
        return value
    protected = entries(record.get('current')) + entries(record.get('previous'))
    owned = entries(record.get('owned'))
    history = record.get('successfulVersions', [])
    if not isinstance(history, list): raise ValueError('Invalid sibling web product history')
    for release in history:
        if (not isinstance(release, dict) or not version_key(release.get('version'))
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
        version = version_key(item.get('version'))
        if not version: raise ValueError('Invalid sibling web product provenance')
        pair = (item['tag'], item['id'])
        if pair in versions and versions[pair] != version: raise ValueError('Conflicting sibling web product provenance')
        versions[pair] = version
    current = version_key(history[0]['version']) if history else None
    for item in owned:
        version = versions.get((item['tag'], item['id']))
        # Old receipts have no version evidence. Reloaded pending pairs have
        # their provenance cleared and remain protected until healthy success.
        if not version or not current or version > current: protected.append(item)
    return protected

def sibling_history_references(folder):
    """Read sibling rollback tags solely as protection, never deletion ownership."""
    keep = last_good_references(folder) | operator_shared_references(folder)
    for name in [IMAGE_RECEIPT, '.castlink-owned.json', '.castlink-retention.json']:
        path = folder / name
        if not path.exists() and not path.is_symlink(): continue
        try:
            if folder.is_symlink() or path.is_symlink() or not path.is_file(): raise ValueError('Unverifiable sibling image history')
            record = json.loads(path.read_text(encoding='utf-8-sig'))
            if not isinstance(record, dict) or record.get('schemaVersion') != 1: raise ValueError('Unknown sibling image history')
            if name == IMAGE_RECEIPT:
                record = image_receipt(folder)
                sets = [list(release['images'].values()) for release in record['successfulReleases']]
            elif name == '.castlink-retention.json' and all(key in record for key in ['current', 'previous', 'owned', 'directoryIdentity', 'daemonId']):
                sets = [[entry['tag'] for entry in web_retained_images(record)]]
            else:
                if name == '.castlink-retention.json' and record.get('owner') != 'castlink-windows-retention-v1': raise ValueError('Unknown sibling image history')
                history = record.get('successfulImageSets', [])
                if not isinstance(history, list) or not isinstance(record.get('images'), list): raise ValueError('Invalid sibling image history')
                sets = []
                for release in history:
                    if not isinstance(release, dict) or not isinstance(release.get('commit'), str) or not re.fullmatch(r'[a-f0-9]{40}', release['commit']): raise ValueError('Invalid sibling image history')
                    tags = release.get('images')
                    if not isinstance(tags, list) or any(not isinstance(tag, str) or not tag.endswith(':' + release['commit']) for tag in tags): raise ValueError('Invalid sibling image history')
                    sets.append(tags)
            # An interrupted sibling update can own loaded images before it
            # has containers or a successful version. These are protection only.
            if name != '.castlink-retention.json' or 'successfulImageSets' in record:
                history = record.get('successfulReleases', record.get('successfulImageSets', []))
                current = version_key(history[0].get('version')) if history else None
                staged = []
                for entry in record.get('images', []):
                    if not isinstance(entry, dict): raise ValueError('Invalid sibling staged image')
                    if 'version' in entry and not version_key(entry['version']): raise ValueError('Invalid sibling product version')
                    if not entry.get('version') or not current or version_key(entry['version']) > current: staged.append(entry.get('tag'))
                sets.append(staged)
            for tags in sets:
                if any(not isinstance(tag, str) or not IMAGE_TAG.fullmatch(tag) for tag in tags): raise ValueError('Invalid sibling image history')
                keep.update(tags)
        except (OSError, TypeError, KeyError, AttributeError) as error:
            raise ValueError('Cannot verify sibling image history') from error
    return keep


def operator_shared_references(folder):
    """Operator history grants protection only; legacy/unknown data fails closed."""
    path = folder / OPERATOR_IMAGE_RECEIPT
    if not path.exists() and not path.is_symlink(): return set()
    try:
        if folder.is_symlink() or path.is_symlink() or not path.is_file() or path.stat().st_size > 8 * 1024 * 1024:
            raise ValueError()
        record = json.loads(path.read_text(encoding='utf-8'))
        entries = record.get('sharedImages')
        if record.get('schemaVersion') != 1 or not isinstance(entries, list): raise ValueError()
        keep = set()
        for entry in entries:
            if (not isinstance(entry, dict) or set(entry) != {'tag', 'id'} or
                    not isinstance(entry['tag'], str) or not re.fullmatch(r'castlink-easy-web:[a-f0-9]{40}', entry['tag']) or
                    not isinstance(entry['id'], str) or not re.fullmatch(r'sha256:[a-f0-9]{64}', entry['id'])):
                raise ValueError()
            keep.add(entry['tag'])
            keep.add(entry['id'])
        return keep
    except (ValueError, OSError, TypeError, AttributeError):
        raise ValueError('Cannot verify operator shared-image history; cleanup deferred') from None


def cleanup_images(folder, state):
    receipt = image_receipt(folder)
    keep = set(state['release']['images'].values())
    keep.update(last_good_references(folder))
    keep.update(operator_shared_references(folder))
    for release in receipt['successfulReleases']: keep.update(release['images'].values())
    current_version = version_key(state['release'].get('version'))
    # Only healthy successful releases supply version provenance. An image with
    # no such provenance may be an interrupted or future staged update.
    keep.update(entry['tag'] for entry in receipt['images']
                if not entry.get('version') or not current_version or version_key(entry['version']) > current_version)
    # Snapshot sibling current and successful rollback references before any
    # Docker deletion, including installations with no remaining containers.
    evidence = [IMAGE_RECEIPT, '.castlink-owned.json', '.castlink-retention.json', OPERATOR_IMAGE_RECEIPT, 'compose.json', 'compose.yml', 'compose.yaml']
    siblings = {path.parent for name in evidence for path in folder.parent.glob('*/' + name)}
    siblings.update(root for root in OPERATOR_DEFAULT_ROOTS
                    if (root / OPERATOR_IMAGE_RECEIPT).exists() or (root / OPERATOR_IMAGE_RECEIPT).is_symlink())
    for sibling in siblings:
        if sibling == folder: continue
        keep.update(sibling_history_references(sibling))
        if any((sibling / name).exists() for name in ['compose.yml', 'compose.yaml']): raise ValueError('Cannot verify sibling Compose references')
        other = sibling / 'compose.json'
        if not other.exists() and not other.is_symlink(): continue
        try:
            if sibling.is_symlink() or other.is_symlink(): raise ValueError('Cannot verify sibling Compose references')
            configuration = json.loads(other.read_text(encoding='utf-8'))
            services = configuration['services']
            if not isinstance(services, dict): raise ValueError('Cannot verify sibling Compose references')
            for service in services.values():
                if not isinstance(service, dict) or not isinstance(service.get('image'), str): raise ValueError('Cannot verify sibling Compose references')
                keep.add(service['image'])
        except (OSError, KeyError, TypeError) as error: raise ValueError('Cannot verify sibling Compose references') from error
    # Capture every protected root before any image removal; failed observation
    # leaves cleanup for a later attempt rather than assuming an empty graph.
    protection = parent_protection(keep) if receipt['parents'] else None
    retained = []
    for entry in receipt['images']:
        tag = entry['tag']
        if tag in keep: retained.append(entry); continue
        # Include stopped containers and never force removal; re-check exact identity.
        identity = docker(['image', 'ls', '--quiet', '--no-trunc', tag]).strip()
        if not identity: continue
        if identity != entry['id']:
            retained.append(entry); continue
        containers = docker(['ps', '-aq', '--filter', 'ancestor=' + tag]).split()
        if any(docker(['inspect', container, '--format', '{{.Config.Image}}']).strip() == tag for container in containers):
            retained.append(entry); continue
        if protection is None: protection = parent_protection(keep)
        protected, roots, current_ids = protection
        # Removing an obsolete alias of an exact current image preserves its ID.
        # A distinct ancestor (including modern layer-prefix ancestry) must stay.
        if identity not in current_ids:
            info = image_info(identity); layers = image_layers(info)
            if identity in protected or (roots and (layers is None or any(image_layers(root) is None or image_layers(root)[:len(layers)] == layers for root in roots))):
                retained.append(entry); continue
        docker(['image', 'rm', '--no-prune', tag])
    receipt['images'] = retained
    if protection is not None: cleanup_parent_images(receipt, protection)
    write_private(folder / IMAGE_RECEIPT, receipt)


SYSTEMD_UNITS = Path('/etc/systemd/system')
RETENTION_DIR = '.castlink-retention'
DOCKER_BINDING = None
UPDATE_ENDPOINT = None
UPDATE_IDENTITY = None


def systemctl(args):
    try: result = subprocess.run(['systemctl', *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    except subprocess.TimeoutExpired: raise ValueError('Retention scheduler operation timed out') from None
    if result.returncode: raise ValueError('Retention scheduler operation failed')


def docker_identity():
    if UPDATE_IDENTITY is not None:
        daemon = docker(['info', '--format', '{{.ID}}'], timeout=30).strip()
        if not daemon or '\n' in daemon: raise ValueError('Invalid Docker daemon identity')
        return {**UPDATE_IDENTITY, 'daemon': daemon}
    context = docker(['context', 'show'], timeout=30).strip()
    if not context or '\n' in context: raise ValueError('Invalid Docker context')
    endpoint = docker(['context', 'inspect', context, '--format', '{{.Endpoints.docker.Host}}'], timeout=30).strip()
    # This standalone Ubuntu cleanup is local, including a rootless Unix socket.
    # Do not schedule a remote daemon or allow an unattended SSH password prompt.
    if os.environ.get('DOCKER_HOST') and DOCKER_BINDING is None:
        raise ValueError('Use a named local Docker context for scheduled cleanup')
    if not endpoint.startswith('unix:///') or '\n' in endpoint: raise ValueError('Retention requires a local Docker socket')
    daemon = docker(['info', '--format', '{{.ID}}'], timeout=30).strip()
    if not daemon or '\n' in daemon: raise ValueError('Invalid Docker daemon identity')
    return {'context': context, 'endpoint': endpoint, 'daemon': daemon}


def retention_units(folder, state):
    name = 'castlink-retention-' + state['installationId']
    helper = folder / RETENTION_DIR / 'linux-compose-setup.py'
    def quote(value): return '"' + str(value).replace('\\', '\\\\').replace('"', '\\"').replace('%', '%%').replace('$', '$$').replace('\n', '\\n').replace('\r', '\\r') + '"'
    service = ('[Unit]\nDescription=CastLink installation disk retention\n[Service]\nType=oneshot\nTimeoutStartSec=5min\n'
               'ExecStart=' + ' '.join(quote(v) for v in [sys.executable, helper, 'cleanup', '--state-dir', folder, '--installation-id', state['installationId']]) + '\n')
    timer = '[Unit]\nDescription=CastLink hourly disk retention\n[Timer]\nOnBootSec=15min\nOnUnitActiveSec=1h\n[Install]\nWantedBy=timers.target\n'
    return name, {name + '.service': service, name + '.timer': timer}


def retention_config(folder, state, allow_move=False):
    path = folder / RETENTION_DIR / 'owner.json'
    if path.is_symlink() or path.parent.is_symlink(): raise ValueError('Retention ownership mismatch')
    config = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(config, dict) or config.get('owner') != OWNER or config.get('installationId') != state['installationId']:
        raise ValueError('Retention ownership mismatch')
    if config.get('folder') != str(folder):
        original = config.get('folder')
        if not allow_move or not isinstance(original, str) or not Path(original).is_absolute() or Path(original).exists(): raise ValueError('Retention ownership mismatch')
    if (not isinstance(config.get('docker'), dict) or any(not isinstance(config['docker'].get(key), str) or not config['docker'][key] for key in ['context', 'endpoint', 'daemon'])
            or not isinstance(config.get('dockerConfig'), str) or not Path(config['dockerConfig']).is_absolute()
            or not isinstance(config.get('helperSha256'), str) or not re.fullmatch(r'[a-f0-9]{64}', config['helperSha256'])
            or any(not isinstance(config.get(key, {}), dict) or any(not isinstance(v, str) for v in config.get(key, {}).values()) for key in ['units', 'previousUnits'])):
        raise ValueError('Invalid retention ownership receipt')
    return config


def register_cleanup(folder, state):
    if os.name != 'posix' or os.geteuid() != 0: raise ValueError('Hourly retention registration requires root')
    if not state.get('installationId'): raise ValueError('Missing installation identity')
    name, units = retention_units(folder, state)
    root = folder / RETENTION_DIR
    if root.is_symlink(): raise ValueError('Retention helper ownership mismatch')
    config = retention_config(folder, state, allow_move=True) if root.exists() else None
    previous_units = {}
    for filename, contents in units.items():
        path = SYSTEMD_UNITS / filename
        expected = {contents}
        if config:
            expected.add(config.get('units', {}).get(filename, contents))
            expected.add(config.get('previousUnits', {}).get(filename, contents))
        if path.is_symlink() or (path.exists() and path.read_text(encoding='utf-8') not in expected):
            # Exact previously recorded or newly generated content is required.
            raise ValueError('Retention unit ownership mismatch')
        if path.exists(): previous_units[filename] = path.read_text(encoding='utf-8')
    identity = docker_identity()
    root.mkdir(mode=0o700, exist_ok=True)
    helper = root / 'linux-compose-setup.py'
    write_private(helper, Path(__file__).read_text(encoding='utf-8'))
    config = {'owner': OWNER, 'installationId': state['installationId'], 'folder': str(folder),
              'docker': identity, 'dockerConfig': os.environ.get('DOCKER_CONFIG', str(Path.home() / '.docker')),
              'helperSha256': digest(helper), 'units': units}
    write_private(root / 'owner.json', {**config, 'previousUnits': previous_units})
    for filename, contents in units.items(): write_private(SYSTEMD_UNITS / filename, contents)
    write_private(root / 'owner.json', config)
    systemctl(['daemon-reload'])
    systemctl(['enable', '--now', name + '.timer'])


def refresh_existing_cleanup(folder, state):
    root = folder / RETENTION_DIR
    if not root.exists() and not root.is_symlink(): return
    config = retention_config(folder, state)
    helper = root / 'linux-compose-setup.py'
    current_code = Path(__file__).read_text(encoding='utf-8')
    known_current = hashlib.sha256(current_code.encode()).hexdigest()
    if helper.is_symlink() or not helper.is_file() or digest(helper) not in (config['helperSha256'], known_current):
        raise ValueError('Existing retention helper ownership mismatch')
    # The operation lock excludes a scheduler already running old code. During
    # either atomic replacement, mismatched code/receipt hashes fail closed.
    write_private(helper, current_code)
    config['helperSha256'] = digest(helper)
    write_private(root / 'owner.json', config)


def unregister_cleanup(folder, state):
    name, units = retention_units(folder, state)
    root = folder / RETENTION_DIR
    if not root.exists():
        if any((SYSTEMD_UNITS / name).exists() or (SYSTEMD_UNITS / name).is_symlink() for name in units): raise ValueError('Retention unit ownership mismatch')
        return
    if root.is_symlink(): raise ValueError('Retention helper ownership mismatch')
    config = retention_config(folder, state)
    # Check both before touching either. A foreign unit must survive unchanged.
    for filename, contents in units.items():
        path = SYSTEMD_UNITS / filename
        expected = {config.get('units', {}).get(filename, contents), config.get('previousUnits', {}).get(filename, contents)}
        if path.is_symlink() or (path.exists() and path.read_text(encoding='utf-8') not in expected): raise ValueError('Retention unit ownership mismatch')
    helper = folder / RETENTION_DIR / 'linux-compose-setup.py'
    if helper.is_symlink() or (helper.exists() and digest(helper) != config['helperSha256']): raise ValueError('Retention helper ownership mismatch')
    systemctl(['disable', '--now', name + '.timer'])
    for filename in units:
        path = SYSTEMD_UNITS / filename
        if path.exists(): path.unlink()
    systemctl(['daemon-reload'])
    if helper.exists(): helper.unlink()
    (folder / RETENTION_DIR / 'owner.json').unlink()
    # Do not remove unknown files from the helper directory.
    try: (folder / RETENTION_DIR).rmdir()
    except OSError: pass


def require_active_docker(endpoint):
    # Connecting to docker.socket can activate a stopped daemon. Check its
    # service through systemd first; these commands cannot start that service.
    if endpoint in ['unix:///var/run/docker.sock', 'unix:///run/docker.sock']:
        command = ['systemctl', 'is-active', '--quiet', 'docker.service']
    else:
        match = re.fullmatch(r'unix:///run/user/([0-9]+)/docker.sock', endpoint or '')
        if not match: raise ValueError('Cannot prove this local Docker daemon is active; retention deferred')
        import pwd
        try: username = pwd.getpwuid(int(match[1])).pw_name
        except KeyError: raise ValueError('Unknown rootless Docker owner; retention deferred') from None
        runtime = '/run/user/' + match[1]
        command = ['runuser', '-u', username, '--', 'env', 'XDG_RUNTIME_DIR=' + runtime, 'DBUS_SESSION_BUS_ADDRESS=unix:path=' + runtime + '/bus', 'systemctl', '--user', 'is-active', '--quiet', 'docker.service']
    try: result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    except (OSError, subprocess.TimeoutExpired): raise ValueError('Cannot prove Docker is active; retention deferred') from None
    if result.returncode: raise ValueError('Docker is inactive; retention deferred')


def scheduled_cleanup(folder, state, lang):
    global DOCKER_BINDING
    require_no_pending_update(folder)
    config = retention_config(folder, state)
    helper = folder / RETENTION_DIR / 'linux-compose-setup.py'
    if helper.is_symlink() or digest(helper) != config['helperSha256']: raise ValueError('Retention helper ownership mismatch')
    require_active_docker(config['docker']['endpoint'])
    DOCKER_BINDING = config
    try:
        if docker_identity() != config['docker']: raise ValueError('Retention Docker identity changed')
        if not state.get('completed'): raise ValueError('Installation is incomplete; cleanup deferred')
        cleanup_installation(folder, state, lang)
    finally: DOCKER_BINDING = None


def remember_successful_release(folder, release):
    receipt = image_receipt(folder)
    # History protects tags only. It never grants deletion ownership to a tag
    # that was not recorded by the verified package loader.
    successful = {'commit': release['commit'], 'images': dict(release['images'])}
    current = version_key(release.get('version'))
    if release.get('version') is not None:
        if not current: raise ValueError('Invalid successful product version')
        successful['version'] = release['version']
    history = receipt['successfulReleases']
    candidates = [successful] + [r for r in history if r['commit'] != successful['commit']]
    lower = sorted({version_key(r.get('version')) for r in candidates
                    if version_key(r.get('version')) and current and version_key(r['version']) < current}, reverse=True)[:2]
    retained, seen = [], set()
    for item in candidates:
        key = version_key(item.get('version'))
        if key and current:
            if key in seen or (key < current and key not in lower): continue
            seen.add(key)
        retained.append(item)
    receipt['successfulReleases'] = retained
    for entry in receipt['images']:
        if current and entry['tag'] in successful['images'].values(): entry['version'] = release['version']
    write_private(folder / IMAGE_RECEIPT, receipt)


def finish_retention(folder, state, lang):
    # Health is already committed. A housekeeping failure must not turn a ready
    # server into a failed update, nor undo its release.
    try: remember_successful_release(folder, state['release'])
    except (ValueError, OSError, KeyError):
        print(UPDATE_TEXT[lang]['cleanup']); return
    try: register_cleanup(folder, state)
    except (ValueError, OSError, KeyError): print(UPDATE_TEXT[lang]['cleanup'])
    cleanup_installation(folder, state, lang)


def cleanup_installation(folder, state, lang):
    try:
        require_no_pending_update(folder)
        cleanup_images(folder, state)
        cleanup_legacy_backups(folder, state)
        cleanup_staging(folder, state)
    except (ValueError, OSError): print(UPDATE_TEXT[lang]['cleanup'])


def remember_staging(root, state):
    files = {str(p.relative_to(root)): digest(p) for p in root.rglob('*') if p.is_file()}
    write_private(root / STAGING_RECEIPT, {'owner': OWNER, 'installationId': state['installationId'], 'files': files})


def cleanup_staging(folder, state):
    for root in folder.glob('.castlink-update-*'):
        if root.is_symlink() or not root.is_dir(): continue
        try:
            marker = root / STAGING_RECEIPT
            if marker.is_symlink() or marker.stat().st_size > 8 * 1024 * 1024: continue
            receipt = json.loads(marker.read_text(encoding='utf-8'))
            files = receipt.get('files')
            if receipt.get('owner') != OWNER or receipt.get('installationId') != state['installationId'] or not isinstance(files, dict): continue
            expected = {STAGING_RECEIPT, *files}
            actual, directories = set(), set()
            for path in root.rglob('*'):
                if path.is_symlink(): raise ValueError('Changed staging directory')
                if path.is_dir(): directories.add(str(path.relative_to(root))); continue
                if not path.is_file(): raise ValueError('Changed staging file')
                actual.add(str(path.relative_to(root)))
            if actual != expected: continue
            parents = {str(parent) for name in files for parent in Path(name).parents if str(parent) != '.'}
            if directories != parents: continue
            for name, checksum in files.items():
                if not re.fullmatch(r'[a-f0-9]{64}', checksum) or digest(safe_member(root, name)) != checksum: raise ValueError('Changed staging artifact')
            shutil.rmtree(root)
        except (ValueError, OSError, KeyError, TypeError): continue


def cleanup_legacy_backups(folder, state):
    # Historical archives have no creation/ownership receipt. A manual copy has
    # the same UUID, filename pattern and valid hashes; those prove integrity,
    # not permission to delete. Standalone does not create automatic backups.
    return


@contextmanager
def bound_update_docker():
    global UPDATE_ENDPOINT, UPDATE_IDENTITY
    previous = UPDATE_ENDPOINT, UPDATE_IDENTITY
    identity = docker_identity()
    UPDATE_ENDPOINT = identity['endpoint']
    UPDATE_IDENTITY = identity
    try: yield
    finally: UPDATE_ENDPOINT, UPDATE_IDENTITY = previous


@bound_update_docker()
def apply_update(folder, state, package, release, lang):
    require_no_pending_update(folder)
    if state.get('completed') is not True: raise ValueError('Finish the existing installation before updating')
    preserved_environment(folder)
    previous = runtime_snapshot(folder, state)
    proposed = candidate_runtime(previous, release)
    binding = docker_identity()
    old_images = verified_local_images(folder, state['release'])
    verify_running_scope(folder, state, old_images)
    remember_successful_release(folder, state['release'])
    load_images(package, release)
    remember_images(folder, release)
    new_images = verified_local_images(folder, release)
    if old_images['postgres'] != new_images['postgres']:
        raise ValueError('PostgreSQL image changes require a separately verified migration procedure')
    old_contract = image_schema_contract(old_images['web'])
    new_contract = image_schema_contract(new_images['web'])
    if old_contract != new_contract: raise ValueError('Database migration contract changed; automatic update and rollback are not permitted')
    journal = {'schemaVersion': 1, 'owner': OWNER, 'installationId': state['installationId'],
        'project': state['project'], 'stateDirectory': str(folder.resolve()), 'stage': 'prepared', 'candidateMayHaveRun': False,
        'previous': previous, 'candidate': proposed, 'docker': binding,
        'previousImages': old_images, 'candidateImages': new_images, 'schemaContract': old_contract,
        'secretsSha256': digest(folder / 'secrets.json')}
    refresh_existing_cleanup(folder, state)
    write_private(folder / UPDATE_JOURNAL, journal)
    resume_update(folder, state, lang)


def candidate_runtime(previous, release):
    proposed = json.loads(json.dumps(previous))
    configuration = json.loads(proposed['files']['compose.json']['text'])
    services = configuration.get('services', {})
    required = {'web', 'postgres', 'livekit', 'caddy'}
    if not required <= set(services) or set(services) - required - {'presentation-converter'}:
        raise ValueError('Unsupported installed service configuration; reconcile before updating')
    for name, service in services.items():
        image_name = 'web' if name == 'presentation-converter' else name
        if service.get('image') != previous['state']['release']['images'].get(image_name):
            raise ValueError('Installed service image differs from last-good release')
        if name == 'presentation-converter' and (service.get('network_mode') != 'none' or
                service.get('command') != ['python3', '/app/scripts/presentation-converter/server.py']):
            raise ValueError('Unsupported converter configuration')
        service['image'] = release['images'][image_name]
    text = json.dumps(configuration, indent=2) + '\n'
    proposed['files']['compose.json'] = {'text': text, 'sha256': hashlib.sha256(text.encode()).hexdigest()}
    proposed['state'].update(release=release, completed=False)
    return proposed


def runtime_snapshot(folder, state):
    files = {}
    for name in RUNTIME_FILES:
        path = folder / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 1024 * 1024:
            raise ValueError('Runtime configuration is not a bounded regular file')
        value = path.read_bytes().decode('utf-8')
        files[name] = {'text': value, 'sha256': hashlib.sha256(value.encode()).hexdigest()}
    return {'state': json.loads(json.dumps(state)), 'files': files}


def verified_local_images(folder, release):
    owned = {item['tag']: item['id'] for item in image_receipt(folder)['images']}
    identities = {}
    for name, tag in release['images'].items():
        expected = owned.get(tag)
        if not expected: raise ValueError('Installed release image ownership is missing')
        actual = docker(['image', 'inspect', '--format', '{{.Id}}', tag]).strip()
        if actual != expected: raise ValueError('Installed release image identity changed')
        identities[name] = actual
    return identities


def verify_running_scope(folder, state, images):
    text, raw = preserved_environment(folder)
    expected = {}
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith('#'): continue
        if '=' not in line: raise ValueError('Ambiguous installed environment')
        key, value = line.split('=', 1)
        if not re.fullmatch('[A-Za-z_][A-Za-z0-9_]*', key) or key in expected:
            raise ValueError('Ambiguous installed environment')
        if key != 'CASTLINK_STORAGE_BACKEND' and (value != value.strip() or any(c in value for c in ('$', '"', "'", '\\', '\x00'))):
            raise ValueError('Environment requires explicit operator reconciliation before update')
        expected[key] = value
    project = state['project']
    ids = docker(['ps', '-aq', '--filter', 'label=com.docker.compose.project=' + project,
        '--filter', 'label=com.docker.compose.service=web']).split()
    if len(ids) != 1: raise ValueError('One existing installation web container is required for scope verification')
    observed = json.loads(docker(['inspect', ids[0]]))
    if len(observed) != 1: raise ValueError('Cannot verify existing web container')
    container = observed[0]; labels = container.get('Config', {}).get('Labels', {})
    if (labels.get('com.docker.compose.project') != project or labels.get('com.docker.compose.service') != 'web' or
            container.get('Image') != images['web']): raise ValueError('Existing web container identity differs from last-good release')
    actual = {}
    for line in container['Config']['Env']:
        key, value = line.split('=', 1)
        if key in actual: raise ValueError('Ambiguous effective container environment')
        actual[key] = value
    normalize = lambda value: (value or 'json').strip().lower()
    if normalize(actual.get('CASTLINK_STORAGE_BACKEND', '')) != normalize(raw):
        raise ValueError('Configured and effective storage backends differ; reconcile explicitly before updating')
    if actual.get('CASTLINK_STORAGE_BACKEND', '') not in (raw, raw.strip()):
        raise ValueError('Configured and effective backend spellings differ; reconcile explicitly before updating')
    for key in ('STUDIOLINK_INSTALLATION_ID', 'STUDIOLINK_DATA_DIR', 'STUDIOLINK_ROOMS_FILE', 'STUDIOLINK_DEFAULT_STUDIO_ID',
                'DATABASE_URL', 'CASTLINK_CONTROL_PLANE_DATABASE_URL',
                'CASTLINK_CONTROL_PLANE_URL', 'CASTLINK_ENFORCE_NODE_ADMISSION', 'CASTLINK_NODE_ID'):
        if actual.get(key, '') != expected.get(key, ''): raise ValueError('Configured and effective installation scope differ')
    if expected.get('STUDIOLINK_INSTALLATION_ID') != state['installationId'] or expected.get('STUDIOLINK_DATA_DIR') != '/data':
        raise ValueError('Configured storage scope differs from installation')
    mounts = [item for item in container.get('Mounts', []) if item.get('Destination') == '/data']
    if len(mounts) != 1 or mounts[0].get('Type') != 'volume' or mounts[0].get('Name') != project + '_web-data':
        raise ValueError('Effective data mount differs from installation')
    rooms = expected.get('STUDIOLINK_ROOMS_FILE', '')
    if rooms and (not rooms.startswith('/data/') or '..' in Path(rooms).parts or '\\' in rooms or Path(rooms).name in ('', '.')):
        raise ValueError('Room storage path is outside the verified data volume')
    allowed = {'/data': project + '_web-data', '/run/castlink-converter': project + '_converter-socket'}
    seen = set()
    for mount in container.get('Mounts', []):
        destination = mount.get('Destination')
        if (destination in seen or destination not in allowed or mount.get('Type') != 'volume' or
                mount.get('Name') != allowed[destination]):
            raise ValueError('Existing web container has unsupported data mounts')
        seen.add(destination)


SCHEMA_CONTRACT_JS = r"""
const fs=require('node:fs'),crypto=require('node:crypto');
try{
const paths=['scripts/setup-database-v1.mjs','scripts/setup-database-schema.mjs','scripts/postgres-migrate.mjs'];
for(const dir of ['infrastructure/postgres','infrastructure/control-plane'])
 for(const name of fs.readdirSync(dir).filter(n=>/^\d.*\.sql$/.test(n)).sort())paths.push(dir+'/'+name);
const h=crypto.createHash('sha256');for(const p of paths){h.update(p+'\0');h.update(fs.readFileSync(p));h.update('\0');}
console.log(JSON.stringify({schemaVersion:1,sha256:h.digest('hex')}));
}catch{process.exitCode=3;}
"""


def image_schema_contract(image):
    result = json.loads(docker(['run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--entrypoint', 'node',
        image, '-e', SCHEMA_CONTRACT_JS], timeout=60))
    if not isinstance(result, dict) or result.get('schemaVersion') != 1 or not re.fullmatch('[a-f0-9]{64}', result.get('sha256', '')):
        raise ValueError('Unverifiable database migration contract')
    return result['sha256']


SCHEMA_RECEIPT_JS = r"""
(async()=>{let pool;try{
const {createRequire}=await import('node:module'),require=createRequire('/app/apps/web/package.json');
const {schema,scripts,contentHash}=await import('/app/scripts/setup-database-v1.mjs');
await scripts();pool=new (require('pg').Pool)({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:5000,statement_timeout:10000});
const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await schema(c);
const r=await c.query('SELECT installation_id,content_hash,migrations_verified,seed_verified FROM public.castlink_setup_bootstrap WHERE singleton=true');
if(r.rows.length!==1||r.rows[0].installation_id!==process.env.STUDIOLINK_INSTALLATION_ID||r.rows[0].content_hash!==contentHash||!r.rows[0].migrations_verified||!r.rows[0].seed_verified)throw Error();
await c.query('COMMIT');console.log(JSON.stringify({schemaVersion:1,installationId:process.env.STUDIOLINK_INSTALLATION_ID,contentHash}));
}finally{c.release();}
}catch{process.exitCode=3;}finally{if(pool)await pool.end();}})();
"""


def update_probe(folder, state, image, arguments, raw_backend):
    # Only the verified existing installation network and volume may be used.
    configuration = json.loads((folder / 'compose.json').read_text())
    project = state['project']; volume = project + '_web-data'; network = project + '_default'
    if (configuration.get('name') != project or
            configuration.get('volumes', {}).get('web-data', {}).get('name') != volume or
            configuration.get('services', {}).get('web', {}).get('env_file') != ['web.env']):
        raise ValueError('Update probe configuration scope mismatch')
    for kind, name, label in [('network', network, 'network'), ('volume', volume, 'volume')]:
        obj = json.loads(docker([kind, 'inspect', name]))
        expected = 'default' if kind == 'network' else 'web-data'
        if (len(obj) != 1 or obj[0].get('Name') != name or
                obj[0].get('Labels', {}).get('com.docker.compose.project') != project or
                obj[0].get('Labels', {}).get('com.docker.compose.' + label) != expected):
            raise ValueError('Update probe resource ownership mismatch')
    return docker(['run', '--rm', '--pull', 'never', '--read-only', '--cap-drop', 'ALL',
        '--security-opt', 'no-new-privileges:true', '--network', network,
        '--mount', 'type=volume,src=' + volume + ',dst=/data,readonly',
        '--env-file', str(folder / 'web.env'), '--env', 'CASTLINK_STORAGE_BACKEND=' + raw_backend,
        '--entrypoint', 'node', image, *arguments], folder=folder, timeout=90)


def schema_receipt(folder, state, image):
    _, backend = preserved_environment(folder)
    result = json.loads(update_probe(folder, state, image, ['-e', SCHEMA_RECEIPT_JS], backend))
    if (not isinstance(result, dict) or result.get('schemaVersion') != 1 or result.get('installationId') != state['installationId'] or
            not re.fullmatch('[a-f0-9]{64}', result.get('contentHash', ''))):
        raise ValueError('Update schema receipt is invalid')
    return result


def check_update_storage(folder, state, image):
    _, raw = preserved_environment(folder)
    if (raw or 'json').strip().lower() != 'postgres': return
    result = json.loads(update_probe(folder, state, image,
        ['/app/scripts/storage-inventory.mjs', '--check-update'], raw))
    if result != {'schemaVersion': 1, 'installationId': state['installationId'], 'policy': 'safe'}:
        raise ValueError('Storage update policy did not approve this installation')


def read_update_journal(folder, state, filename=UPDATE_JOURNAL):
    path = folder / filename
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError('Update journal is missing or unsafe')
    try:
        value = json.loads(path.read_text())
        if 'candidateMayHaveRun' in value and type(value['candidateMayHaveRun']) is not bool: raise ValueError()
        if (value['schemaVersion'] != 1 or value['owner'] != OWNER or
                value['installationId'] != state['installationId'] or value['project'] != state['project'] or
                value['stateDirectory'] != str(folder.resolve()) or value['secretsSha256'] != digest(folder / 'secrets.json') or
                value['stage'] not in ('prepared', 'quiescing', 'quiesced', 'applying', 'verifying', 'committed', 'rolling-back')):
            raise ValueError()
        for key in ('previous', 'candidate'):
            snapshot = value[key]; saved = snapshot['state']
            if saved['installationId'] != state['installationId'] or saved['project'] != state['project'] or saved['owner'] != OWNER:
                raise ValueError()
            validate_config(saved)
            if set(snapshot['files']) != set(RUNTIME_FILES): raise ValueError()
            for entry in snapshot['files'].values():
                if hashlib.sha256(entry['text'].encode()).hexdigest() != entry['sha256']: raise ValueError()
        for name in RUNTIME_FILES:
            path = folder / name
            if path.is_symlink() or not path.is_file() or digest(path) not in {
                    value[key]['files'][name]['sha256'] for key in ('previous', 'candidate')}:
                raise ValueError()
        if state['release'] not in (value['previous']['state']['release'], value['candidate']['state']['release']): raise ValueError()
        if docker_identity() != value['docker']: raise ValueError()
        for key, images in [('previous', 'previousImages'), ('candidate', 'candidateImages')]:
            if verified_local_images(folder, value[key]['state']['release']) != value[images]: raise ValueError()
        return value
    except (KeyError, TypeError, AttributeError, json.JSONDecodeError, ValueError):
        raise ValueError('Update journal or installation evidence changed; manual inspection required') from None


def journal_stage(folder, journal, stage):
    if journal.get('stage') in ('applying', 'verifying', 'committed') or stage in ('applying', 'verifying', 'committed'):
        journal['candidateMayHaveRun'] = True
    journal['stage'] = stage
    write_private(folder / UPDATE_JOURNAL, journal)


def restore_runtime(folder, snapshot):
    for name in RUNTIME_FILES: write_private(folder / name, snapshot['files'][name]['text'])


def quiesce_update(folder, journal):
    # A reboot after `stop` preserves Docker's manually-stopped service state.
    journal_stage(folder, journal, 'quiescing')
    compose(folder, journal['previous']['state'], ['stop', 'caddy', 'web', 'presentation-converter', 'livekit'])
    journal_stage(folder, journal, 'quiesced')


def finish_update_journal(folder, state, lang):
    # The pointer is committed before journal removal; interruption is replayable.
    journal = json.loads((folder / UPDATE_JOURNAL).read_text())
    if journal['stage'] == 'committed': write_private(folder / UPDATE_LASTGOOD, journal)
    (folder / UPDATE_JOURNAL).unlink()
    sync_directory(folder)
    finish_retention(folder, state, lang)


@bound_update_docker()
def resume_update(folder, state, lang):
    journal = read_update_journal(folder, state)
    if journal['stage'] == 'rolling-back': raise ValueError('Rollback is pending; use rollback-update')
    if journal['stage'] == 'committed':
        compose(folder, journal['candidate']['state'], ['up', '-d', '--pull', 'never', '--wait', '--wait-timeout', '180'])
        probe_origin(folder, journal['candidate']['state'])
        state.update(journal['candidate']['state'])
        state['completed'] = True
        write_private(folder / STATE, state)
        finish_update_journal(folder, state, lang)
        return
    candidate = journal['candidate']['state']
    quiesce_update(folder, journal)
    # Restore a coherent previous configuration even after a partially applied set.
    restore_runtime(folder, journal['previous'])
    compose(folder, journal['previous']['state'], ['up', '-d', '--no-deps', '--pull', 'never', '--wait', '--wait-timeout', '180', 'postgres'])
    receipt = schema_receipt(folder, journal['previous']['state'], journal['candidateImages']['web'])
    if journal.get('schemaReceipt') and receipt != journal['schemaReceipt']:
        raise ValueError('Observed schema differs from update receipt')
    journal['schemaReceipt'] = receipt
    check_update_storage(folder, candidate, journal['candidateImages']['web'])
    journal_stage(folder, journal, 'applying')
    restore_runtime(folder, journal['candidate'])
    compose(folder, candidate, ['up', '-d', '--pull', 'never', '--wait', '--wait-timeout', '180'])
    journal_stage(folder, journal, 'verifying')
    complete(folder, candidate, persist=False)
    if schema_receipt(folder, candidate, journal['candidateImages']['web']) != receipt:
        raise ValueError('Candidate changed the verified database schema')
    journal['candidate']['state'] = candidate
    journal_stage(folder, journal, 'committed')
    write_private(folder / STATE, candidate)
    state.clear(); state.update(candidate)
    finish_update_journal(folder, state, lang)


@bound_update_docker()
def rollback_update(folder, state, lang):
    if not (folder / UPDATE_JOURNAL).exists() and not (folder / UPDATE_JOURNAL).is_symlink():
        saved = read_update_journal(folder, state, UPDATE_LASTGOOD)
        if saved['stage'] != 'committed' or state['release'] != saved['candidate']['state']['release']:
            raise ValueError('No last-good rollback matches the current release')
        require_alias_rollback_contract(saved)
        refresh_existing_cleanup(folder, state)
        journal_stage(folder, saved, 'rolling-back')
        journal = saved
    else:
        journal = read_update_journal(folder, state)
        require_alias_rollback_contract(journal)
    if journal['stage'] == 'committed': raise ValueError('Update already committed; resume-update completes housekeeping')
    previous = journal['previous']['state']
    journal_stage(folder, journal, 'rolling-back')
    compose(folder, previous, ['stop', 'caddy', 'web', 'presentation-converter', 'livekit'])
    restore_runtime(folder, journal['previous'])
    compose(folder, previous, ['up', '-d', '--no-deps', '--pull', 'never', '--wait', '--wait-timeout', '180', 'postgres'])
    receipt = schema_receipt(folder, previous, journal['previousImages']['web'])
    if journal.get('schemaReceipt') and receipt != journal['schemaReceipt']:
        raise ValueError('Schema compatibility is unproven; rollback refused without restoring data')
    compose(folder, previous, ['up', '-d', '--pull', 'never', '--wait', '--wait-timeout', '180'])
    probe_origin(folder, previous)
    write_private(folder / STATE, previous)
    state.clear(); state.update(previous)
    finish_update_journal(folder, state, lang)


STORAGE_CONTRACT_JS = r"""
(async()=>{try{
const fs=require('node:fs'),crypto=require('node:crypto'),file='/app/scripts/storage-backend.mjs';
const {storageBackend}=await import(file);
for(const [input,want] of [['','json'],['json','json'],['postgres','postgres'],['POSTGRES','postgres'],[' Postgres ','postgres']])
 if(storageBackend(input)!==want)throw Error();
for(const input of [' ','unknown']){let refused=false;try{storageBackend(input);}catch{refused=true;}if(!refused)throw Error();}
console.log(JSON.stringify({schemaVersion:1,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}));
}catch{console.log(JSON.stringify({schemaVersion:1,sha256:null}));}})();
"""


def image_storage_contract(image):
    result = json.loads(docker(['run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--entrypoint', 'node',
        image, '-e', STORAGE_CONTRACT_JS], timeout=60))
    if (not isinstance(result, dict) or result.get('schemaVersion') != 1 or
            not isinstance(result.get('sha256'), str) or not re.fullmatch('[a-f0-9]{64}', result['sha256'])):
        return None
    return result['sha256']


def require_alias_rollback_contract(journal):
    env = journal['previous']['files']['web.env']['text']
    values = [line.split('=', 1)[1] for line in env.splitlines() if line.startswith('CASTLINK_STORAGE_BACKEND=')]
    raw = values[0] if values else ''
    if raw == 'postgres' or (raw or 'json').strip().lower() != 'postgres': return
    activated = (journal['stage'] in ('applying', 'verifying', 'committed') or
                 journal.get('candidateMayHaveRun', journal['stage'] not in ('prepared', 'quiescing', 'quiesced')))
    if activated is False: return
    try:
        old = image_storage_contract(journal['previousImages']['web'])
        new = image_storage_contract(journal['candidateImages']['web'])
        if old and old == new: return
    except (ValueError, OSError, TypeError): pass
    raise ValueError('Rollback refused: the aliased PostgreSQL backend requires identical verified shared storage normalizers; current runtime was not changed')


def last_good_references(folder):
    path = folder / UPDATE_LASTGOOD
    if not path.exists() and not path.is_symlink(): return set()
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 16 * 1024 * 1024: raise ValueError()
        saved = json.loads(path.read_text())
        if saved['owner'] != OWNER or saved['schemaVersion'] != 1 or saved['stateDirectory'] != str(folder.resolve()): raise ValueError()
        previous = saved['previous']['state']
        if previous['installationId'] != saved['installationId']: raise ValueError()
        tags = set(previous['release']['images'].values())
        if any(not IMAGE_TAG.fullmatch(tag) for tag in tags): raise ValueError()
        return tags
    except (ValueError, OSError, KeyError, TypeError):
        raise ValueError('Cannot verify last-good image protection; cleanup deferred') from None


@contextmanager
def installation_lock(folder):
    handle = (folder / '.castlink-operation.lock').open('a+b')
    try:
        if os.name == 'posix':
            import fcntl
            try: fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError: raise ValueError('Another CastLink operation is already running') from None
        else:
            import msvcrt
            handle.write(b'0'); handle.flush(); handle.seek(0)
            try: msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError: raise ValueError('Another CastLink operation is already running') from None
        yield
    finally: handle.close()


def validate_config(config):
    c = json.loads(json.dumps(config))
    if c.get('setupMode') not in ('quick', 'advanced'): raise ValueError('setupMode must be quick or advanced')
    n = c.get('network', {})
    if n.get('mode') not in ('https', 'http', 'proxy'): raise ValueError('Invalid network mode')
    origin = n.get('publicOrigin', '')
    u = urlsplit(origin)
    if (u.scheme not in ('http', 'https') or not u.hostname or u.username or u.password or
            u.path not in ('', '/') or u.query or u.fragment or
            not re.fullmatch(r'[A-Za-z0-9.-]+', u.hostname) or '..' in u.hostname or
            any(ch.isspace() for ch in origin)):
        raise ValueError('publicOrigin must be an absolute HTTP(S) origin')
    try: origin_port = u.port
    except ValueError: raise ValueError('Invalid origin port') from None
    if u.scheme != ('http' if n['mode'] == 'http' else 'https'): raise ValueError('Wrong origin scheme for mode')
    n['publicOrigin'] = origin.rstrip('/')
    ipv4(n.get('bindAddress')); ipv4(n.get('mediaIp'))
    if n['mediaIp'] in ('0.0.0.0','255.255.255.255'): raise ValueError('Media IPv4 must identify the server')
    for key in ('httpPort', 'httpsPort', 'iceTcpPort', 'iceUdpPort', 'turnUdpPort', 'relayPortStart', 'relayPortEnd'):
        if type(n.get(key)) is not int or not 1 <= n[key] <= 65535: raise ValueError('Invalid port: ' + key)
    if n['relayPortEnd'] < n['relayPortStart'] or n['relayPortEnd'] - n['relayPortStart'] > 1023:
        raise ValueError('relay range must contain between 1 and 1024 ports')
    if len({n['iceUdpPort'], n['turnUdpPort']}) != 2 or any(n['relayPortStart'] <= n[k] <= n['relayPortEnd'] for k in ('iceUdpPort', 'turnUdpPort')):
        raise ValueError('UDP port collision')
    if n['iceTcpPort'] in ([n['httpPort']] if n['mode'] in ('http', 'proxy') else [n['httpPort'], n['httpsPort']]):
        raise ValueError('TCP port collision')
    if n['mode'] == 'https' and n['httpPort'] == n['httpsPort']: raise ValueError('TCP port collision')
    proxies = n.get('trustedProxies', [])
    if not isinstance(proxies, list): raise ValueError('trustedProxies must be a list')
    for item in proxies:
        try: net = ipaddress.IPv4Network(item, strict=False)
        except (ValueError, TypeError): raise ValueError('Invalid trusted proxy IPv4/CIDR') from None
        if net.prefixlen == 0: raise ValueError('Do not trust every proxy address')
    if n['mode'] == 'proxy' and not proxies:
        raise ValueError('Proxy mode requires explicit trustedProxies')
    if n['mode'] != 'proxy' and proxies: raise ValueError('trustedProxies require proxy mode')
    if n['mode'] != 'proxy' and (origin_port or (80 if u.scheme == 'http' else 443)) != n['httpPort' if n['mode'] == 'http' else 'httpsPort']:
        raise ValueError('Origin port must match the published port')
    c['publicHttps'] = c.get('publicHttps', not ipv4(n['mediaIp']).is_private)
    if type(c['publicHttps']) is not bool: raise ValueError('publicHttps must be boolean')
    return c


def load_state(folder):
    state = json.loads((folder / STATE).read_text(encoding='utf-8'))
    if state.get('owner') != OWNER: raise ValueError('This is not a standalone Linux Compose installation; use its original installer')
    validate_config(state)
    if not re.fullmatch(r'[a-f0-9-]{36}', state.get('installationId', '')): raise ValueError('Invalid installation identity')
    if state.get('project') != 'castlink-linux-' + state['installationId'].replace('-', ''): raise ValueError('Invalid project identity')
    return state


def init_state(folder, config, release, room_creation_password_hash=None):
    folder = Path(folder)
    if (folder / STATE).exists():
        state = load_state(folder)
        if not (folder / 'secrets.json').is_file(): raise ValueError('Existing secrets missing; restore a backup')
        return state
    if (folder / 'secrets.json').exists() or (folder / 'compose.json').exists(): raise ValueError('Directory already contains installation files')
    c = validate_config(config)
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    iid = str(uuid.uuid4())
    state = {**c, 'schemaVersion': 1, 'owner': OWNER, 'installationId': iid,
             'nodeId': 'srv-' + iid.replace('-', ''), 'project': 'castlink-linux-' + iid.replace('-', ''),
             'databasePhase': 'new', 'completed': False, 'release': release}
    if room_creation_password_hash is not None:
        if not isinstance(room_creation_password_hash, str) or not re.fullmatch(r'[a-f0-9]{64}', room_creation_password_hash):
            raise ValueError('Invalid room creation password hash')
        state['roomCreationPasswordHash'] = room_creation_password_hash
    credentials = {key: secrets.token_hex(32) for key in ('password', 'livekitSecret', 'session', 'encryption', 'setupToken', 'nodeSecret')}
    credentials['livekitKey'] = 'lk_' + secrets.token_hex(16)
    write_private(folder / 'secrets.json', credentials)
    write_private(folder / STATE, state)
    return state


def public_status(state):
    return json.dumps({'origin': state['network']['publicOrigin'], 'mode': state['network']['mode'],
                       'completed': state['completed'], 'commit': state['release']['commit'], 'readiness': state.get('readiness','pending')}, ensure_ascii=False)


def caddy_config(state):
    n = state['network']; u = urlsplit(n['publicOrigin']); proxy = n['mode'] == 'proxy'
    global_lines = [' admin off']
    if n['mode'] != 'https': global_lines.append(' auto_https off')
    else:
        global_lines.extend([' http_port ' + str(n['httpPort']), ' https_port ' + str(n['httpsPort'])])
        if not state['publicHttps']: global_lines.extend([' auto_https disable_redirects', ' skip_install_trust'])
    if n['mode'] == 'https':
        try: ipv4(u.hostname)
        except ValueError: pass
        else: global_lines.append(' default_sni ' + u.hostname)
    if proxy:
        global_lines.extend([' servers {', '  trusted_proxies static ' + ' '.join(n['trustedProxies']), '  trusted_proxies_strict', '  client_ip_headers X-Forwarded-For', ' }'])
    site = 'http://' + u.hostname + ':' + str(n['httpPort']) if n['mode'] != 'https' else n['publicOrigin']
    lines = ['{', *global_lines, '}', site + ' {']
    if n['mode'] == 'https':
        if not state['publicHttps']: lines.append(' tls internal')
        else:
            try: ipv4(u.hostname)
            except ValueError: pass
            else: lines.extend([' tls {', '  issuer acme {', '   dir https://acme-v02.api.letsencrypt.org/directory', '   profile shortlived', '  }', ' }'])
    headers = ['header_up Host ' + u.netloc, 'header_up X-Forwarded-Host ' + u.netloc,
               'header_up X-Forwarded-Proto ' + u.scheme]
    if proxy:
        headers = ['header_up Host ' + u.netloc, 'header_up X-Forwarded-Host {http.vars.proxy_host}',
                   'header_up X-Forwarded-Proto {http.vars.proxy_proto}', 'header_up X-Forwarded-For {client_ip}']
        sources = ' '.join(n['trustedProxies'])
        lines.extend([' route {', '  @untrusted not remote_ip ' + sources,
            *['  request_header @untrusted -' + h for h in ['X-Forwarded-Proto','X-Forwarded-Host','X-Forwarded-For','X-Real-IP','Forwarded']],
            '  vars proxy_proto {scheme}', '  vars proxy_host {http.request.hostport}',
            '  @forwardedProto header X-Forwarded-Proto https', '  vars @forwardedProto proxy_proto https',
            '  @forwardedHost header X-Forwarded-Host *', '  vars @forwardedHost proxy_host {http.request.header.X-Forwarded-Host}'])
    lines.extend([' @rtc path /rtc /rtc/*', ' route @rtc {', '  forward_auth web:3000 {', '   uri /api/media-admission', '   header_up -Upgrade', '   header_up -Connection'])
    lines.extend('   ' + h for h in headers)
    lines.extend(['  }', '  reverse_proxy livekit:7880 {'])
    lines.extend('   ' + h for h in headers)
    lines.extend(['  }', ' }', ' reverse_proxy web:3000 {'])
    lines.extend('  ' + h for h in headers)
    lines.append(' }')
    if proxy: lines.append(' }')
    lines.extend(['}', ''])
    return '\n'.join(lines)


def render(folder, state, release):
    require_no_pending_update(folder)
    validate_config(state)
    existing_env, _ = preserved_environment(folder)
    creation_hash = preserve_creation_password_hash(folder, state)
    c = json.loads((folder / 'secrets.json').read_text(encoding='utf-8')); n = state['network']
    pg = {'POSTGRES_USER': 'castlink', 'POSTGRES_DB': 'castlink', 'POSTGRES_PASSWORD': c['password']}
    env = {'NODE_ENV': 'production', 'CASTLINK_DEPLOYMENT_MODEL': 'self-hosted', 'CASTLINK_STORAGE_BACKEND': 'json',
           'DATABASE_URL': 'postgresql://castlink:' + c['password'] + '@postgres:5432/castlink',
           'LIVEKIT_SERVER_URL': 'http://livekit:7880', 'LIVEKIT_API_KEY': c['livekitKey'], 'LIVEKIT_API_SECRET': c['livekitSecret'],
           'CASTLINK_GUEST_RELAY_ENABLED': '1', 'CASTLINK_TURN_TRANSPORT': 'udp', 'CASTLINK_SESSION_SECRET': c['session'],
           'CASTLINK_DATA_ENCRYPTION_KEY': c['encryption'], 'CASTLINK_SETUP_TOKEN': c['setupToken'],
           'STUDIOLINK_DATA_DIR': '/data', 'STUDIOLINK_INSTALLATION_ID': state['installationId'],
           'STUDIOLINK_DEFAULT_STUDIO_ID': 'studio-default', 'CASTLINK_NODE_ID': state['nodeId'], 'CASTLINK_SERVER_ID': state['nodeId'],
           'CASTLINK_NODE_SECRET': c['nodeSecret'], 'CASTLINK_NODE_TYPE': 'self-hosted', 'CASTLINK_ENFORCE_NODE_ADMISSION': '1',
           'CASTLINK_LICENSE_ENFORCE': '0', 'CASTLINK_CONTROL_PLANE_URL': '', 'CASTLINK_LICENSE_SERVICE_URL': '',
           'STUDIOLINK_TRANSFER_ORIGIN': n['publicOrigin'], 'STUDIOLINK_TRANSFER_SERVER_ID': state['nodeId']}
    env.update(CASTLINK_TURN_ENDPOINT_HOST=n['mediaIp'], CASTLINK_TURN_UDP_PORT=str(n['turnUdpPort']))
    if creation_hash: env['ROOM_CREATION_PASSWORD_SHA256'] = creation_hash
    for filename, values in [('postgres.env', pg), ('web.env', env)]:
        if filename == 'web.env' and existing_env is not None: continue
        write_private(folder / filename, ''.join(k + '=' + v + '\n' for k, v in values.items()))
    lk = {'port': 7880, 'log_level': 'info', 'rtc': {'tcp_port': n['iceTcpPort'], 'udp_port': n['iceUdpPort'],
          'use_external_ip': False, 'node_ip': n['mediaIp'], 'enable_loopback_candidate': ipv4(n['mediaIp']).is_loopback},
          'keys': {c['livekitKey']: c['livekitSecret']}, 'turn': {'enabled': True, 'udp_port': n['turnUdpPort'],
          'relay_range_start': n['relayPortStart'], 'relay_range_end': n['relayPortEnd'], 'allow_restricted_peer_cidrs': [n['mediaIp'] + '/32']}}
    write_private(folder / 'livekit.json', lk)
    write_private(folder / 'Caddyfile', caddy_config(state))
    media_bind = '127.0.0.1' if ipv4(n['mediaIp']).is_loopback else '0.0.0.0'
    ports = [f"{media_bind}:{n[k]}:{n[k]}/{proto}" for k, proto in [('iceTcpPort', 'tcp'), ('iceUdpPort', 'udp'), ('turnUdpPort', 'udp')]]
    ports.append(f"{media_bind}:{n['relayPortStart']}-{n['relayPortEnd']}:{n['relayPortStart']}-{n['relayPortEnd']}/udp")
    http = f"{n['bindAddress']}:{n['httpPort']}:{n['httpPort']}/tcp"
    https = f"{n['bindAddress']}:{n['httpsPort']}:{n['httpsPort']}/tcp"
    services = {
      'postgres': {'env_file': ['postgres.env'], 'volumes': ['postgres-data:/var/lib/postgresql/data'],
        'healthcheck': {'test': ['CMD-SHELL', 'pg_isready -U castlink -d castlink'], 'interval': '5s', 'timeout': '5s', 'retries': 24}},
      'web': {'env_file': ['web.env'], 'volumes': ['web-data:/data', 'converter-socket:/run/castlink-converter:ro'], 'depends_on': {'postgres': {'condition': 'service_healthy'}}},
      'livekit': {'command': ['--config', '/etc/livekit.yaml'], 'environment': ['LIVEKIT_RTC_FLEXFEC_UPSTREAM_ENABLED'],
        'volumes': ['./livekit.json:/etc/livekit.yaml:ro'], 'ports': ports},
      'caddy': {'volumes': ['./Caddyfile:/etc/caddy/Caddyfile:ro', 'caddy-data:/data', 'caddy-config:/config'],
                'ports': [http, https] if n['mode'] == 'https' else [http], 'depends_on': ['web', 'livekit']}}
    services['presentation-converter'] = {'command': ['python3', '/app/scripts/presentation-converter/server.py'],
        'init': True, 'user': '10001:10001', 'read_only': True, 'network_mode': 'none', 'cap_drop': ['ALL'],
        'security_opt': ['no-new-privileges:true'], 'volumes': ['converter-socket:/run/castlink-converter', 'converter-work:/tmp'],
        'mem_limit': '2g', 'pids_limit': 128, 'cpus': 1}
    for name, service in services.items():
        service.update(image=release['images']['web' if name == 'presentation-converter' else name], platform='linux/amd64', restart='unless-stopped', pull_policy='never')
    write_private(folder / 'compose.json', {'name': state['project'], 'services': services,
        'volumes': {name: {'name': state['project'] + '_' + name} for name in ['postgres-data', 'web-data', 'caddy-data', 'caddy-config', 'converter-socket', 'converter-work']}})


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''): h.update(block)
    return h.hexdigest()


def safe_member(root, name):
    if not isinstance(name, str) or '\\' in name or Path(name).is_absolute() or '..' in Path(name).parts:
        raise ValueError('Unsafe package path')
    path = root / name
    if root.resolve() not in path.resolve().parents: raise ValueError('Unsafe package path')
    return path


def verify_package(package):
    package = Path(package).resolve()
    r = json.loads((package / 'payload/release.json').read_text(encoding='utf-8'))
    if r.get('schemaVersion') != 1 or not re.fullmatch('[a-f0-9]{40}', r.get('commit', '')): raise ValueError('Invalid release manifest')
    for key in ('web', 'postgres', 'livekit', 'caddy'):
        if r.get('images', {}).get(key) != 'castlink-easy-' + key + ':' + r['commit']: raise ValueError('Only packaged pinned release images are supported')
        if not re.fullmatch('sha256:[a-f0-9]{64}', r.get('imageIdentities', {}).get(key, '')): raise ValueError('Missing image identity')
    if r.get('imageArchive') != 'images.tar.gz': raise ValueError('Unsafe image archive path')
    files = {**r.get('bundleFiles', {}), **r.get('documentationFiles', {}), 'payload/images.tar.gz': r.get('imageArchiveSha256')}
    for name, expected in files.items():
        file = safe_member(package, name)
        if not file.is_file() or digest(file) != expected: raise ValueError('Package integrity check failed: ' + name)
    return r


def docker(args, folder=None, stdin=None, output=None, timeout=None):
    try:
        environment = None
        command = ['docker', *args]
        if DOCKER_BINDING is not None:
            environment = dict(os.environ)
            environment.pop('DOCKER_HOST', None); environment.pop('DOCKER_CONTEXT', None)
            environment['DOCKER_CONFIG'] = DOCKER_BINDING['dockerConfig']
            command = ['docker', '--context', DOCKER_BINDING['docker']['context'], *args]
        elif UPDATE_ENDPOINT is not None:
            environment = dict(os.environ)
            environment.pop('DOCKER_HOST', None); environment.pop('DOCKER_CONTEXT', None)
            command = ['docker', '--host', UPDATE_ENDPOINT, *args]
        result = subprocess.run(command, env=environment, cwd=folder, input=stdin.encode() if stdin is not None else None,
                                stdout=output if output else subprocess.PIPE, stderr=subprocess.PIPE, check=False, timeout=30 if DOCKER_BINDING else timeout)
    except FileNotFoundError: raise ValueError('Docker with Compose v2 is required') from None
    except subprocess.TimeoutExpired: raise ValueError('Retention Docker operation timed out') from None
    if result.returncode: raise ValueError('Docker operation failed; inspect this installation with docker compose ps/logs locally')
    return result.stdout.decode('utf-8', errors='replace') if result.stdout else ''


def compose(folder, state, args, **kwargs):
    return docker(['compose', '--project-name', state['project'], '-f', str(folder / 'compose.json'), *args], folder=folder, **kwargs)


def load_images(package, release):
    docker(['load', '--input', str(package / 'payload/images.tar.gz')])
    for name in ('web', 'postgres', 'livekit', 'caddy'):
        actual = json.loads(docker(['image', 'inspect', '--format', '{{json .}}', release['images'][name]]))
        # Verified archive + immutable per-commit RepoTags are the cross-store identity.
        # Producer Image IDs are diagnostic: classic/containerd stores may report different IDs.
        if (release['images'][name] not in actual.get('RepoTags', []) or actual.get('Os') != 'linux' or actual.get('Architecture') != 'amd64'):
            raise ValueError('Loaded release tag or Linux amd64 platform does not match package')


def bootstrap_ack(output, state, phase):
    for line in output.splitlines():
        try: value = json.loads(line)
        except ValueError: continue
        if not isinstance(value, dict): continue
        migrations = value.get('migrations', {})
        if not isinstance(migrations, dict): continue
        if (value.get('schemaVersion') == 1 and value.get('contract') == 'castlink-database-v1' and
                value.get('installationId') == state['installationId'] and value.get('nodeId') == state['nodeId'] and value.get('phase') == phase and
                migrations.get('schema') is True and migrations.get('hashes') is True and
                migrations.get('roomVersions') == [1,2,3,4,5,6] and migrations.get('controlVersions') == [1,2,3,4,5]):
            if phase == 'migrations' and value.get('seed') is None: return True
            if phase == 'seed' and value.get('seed') == {'installations':1,'accounts':1,'organizations':1,'memberships':1,'nodes':1,'studios':1,'rooms':0}: return True
    return False


SETUP_JS = '''const http=require('node:http');function req(method,body){return new Promise((resolve,reject)=>{const q=http.request({hostname:'127.0.0.1',port:3000,path:'/api/setup',method,headers:{origin:'http://127.0.0.1:3000',host:'127.0.0.1:3000','content-type':'application/json','x-castlink-setup-token':process.env.CASTLINK_SETUP_TOKEN}},r=>{let b='';r.on('data',x=>b+=x);r.on('end',()=>resolve({status:r.statusCode,body:b}))});q.on('error',reject);q.setTimeout(15000,()=>q.destroy());q.end(body||'')})};(async()=>{const r=await req('POST',JSON.stringify({mode:'public',serverName:'CastLink'}));if(![200,409].includes(r.status))throw Error();const c=await req('GET');if(c.status!==200||JSON.parse(c.body).needsSetup!==false)throw Error()})().catch(()=>{process.exitCode=1});'''


READINESS_JS = r"""const fs=require('node:fs'),tls=require('node:tls');const c=JSON.parse(fs.readFileSync(0,'utf8'));const https=c.scheme==='https';const opts={hostname:'caddy',port:c.port,path:'/api/version',headers:{host:c.authority},timeout:12000};if(https){if(c.ca)opts.ca=fs.readFileSync(c.ca);opts.servername=require('node:net').isIP(c.host)?'':c.host;opts.checkServerIdentity=(_,cert)=>tls.checkServerIdentity(c.host,cert)}const req=require(https?'node:https':'node:http').get(opts,r=>{let b='';r.on('data',x=>{b+=x;if(b.length>65536)req.destroy()});r.on('end',()=>{try{if(r.statusCode!==200||JSON.parse(b).buildId!==c.buildId)throw Error();console.log('CASTLINK_ORIGIN_READY')}catch{process.exitCode=1}})});req.on('error',()=>{process.exitCode=1});req.on('timeout',()=>req.destroy());"""


# Same effective-setting precedence as room-creation-access.ts. This fixed local
# recovery only initializes a missing setting; it cannot rotate an existing one.
CREATION_PASSWORD_JS = r"""const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
try{
 const root=process.env.STUDIOLINK_DATA_DIR;if(!root||!path.isAbsolute(root))throw Error();
 const file=path.join(root,'runtime','room-creation-password.json');
 function configured(){
  try{if(fs.statSync(file).size>2048)throw Error();const v=JSON.parse(fs.readFileSync(file,'utf8'));if(!v||v.schemaVersion!==1||typeof v.hash!=='string'||!/^[a-f0-9]{64}$/.test(v.hash))throw Error();return true;}
  catch(error){if(error.code!=='ENOENT')throw error;}
  const hash=process.env.ROOM_CREATION_PASSWORD_SHA256;
  if(hash){if(!/^[a-f0-9]{64}$/i.test(hash))throw Error();return true;}
  const password=process.env.ROOM_CREATION_PASSWORD;
  if(password){if(!password.trim()||password.length>256)throw Error();return true;}
  return false;
 }
 const raw=fs.readFileSync(0,'utf8');if(raw.length>256)throw Error();const input=JSON.parse(raw);
 if(configured())console.log('CASTLINK_CREATION_CONFIGURED');
 else if(input.hash===null)console.log('CASTLINK_CREATION_MISSING');
 else{
  if(typeof input.hash!=='string'||!/^[a-f0-9]{64}$/.test(input.hash))throw Error();
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temp=file+'.'+crypto.randomUUID()+'.tmp';let created=false;
  try{fs.writeFileSync(temp,JSON.stringify({schemaVersion:1,hash:input.hash}),{flag:'wx',mode:0o600});
   try{fs.linkSync(temp,file);created=true;}catch(error){if(error.code!=='EEXIST'||!configured())throw error;}
  }finally{fs.rmSync(temp,{force:true});}
  console.log(created?'CASTLINK_CREATION_CREATED':'CASTLINK_CREATION_CONFIGURED');
 }
}catch{console.error('Room creation setting is unavailable or corrupt; existing credentials were not replaced.');process.exitCode=1;}"""


def initialize_creation_password(folder, state, source, lang):
    with installation_lock(folder):
        require_no_pending_update(folder)
        state = load_state(folder)
        saved = preserve_creation_password_hash(folder, state)
        original_env = (folder / 'web.env').read_text(encoding='utf-8')
        def request(hash_value):
            result = compose(folder, state, ['exec', '-T', 'web', 'node', '-e', CREATION_PASSWORD_JS], stdin=json.dumps({'hash': hash_value}))
            result = result.strip()
            if result not in ('CASTLINK_CREATION_CONFIGURED', 'CASTLINK_CREATION_MISSING', 'CASTLINK_CREATION_CREATED'):
                raise ValueError('Room creation recovery acknowledgement missing')
            return result
        if request(None) == 'CASTLINK_CREATION_CONFIGURED':
            print(CREATION_TEXT[lang]['configured']); return
        chosen = saved or read_creation_password_hash(source, lang)
        result = request(chosen)
        if result == 'CASTLINK_CREATION_CREATED':
            try:
                state['roomCreationPasswordHash'] = chosen
                write_private(folder / STATE, state)
                # Recovery from a new archive must not rerender an old deployment.
                # Add only its credential line; keep release/compose/keys untouched.
                lines = [line for line in original_env.splitlines(keepends=True) if not line.startswith('ROOM_CREATION_PASSWORD_SHA256=')]
                updated = ''.join(lines)
                if updated and not updated.endswith('\n'): updated += '\n'
                updated += 'ROOM_CREATION_PASSWORD_SHA256=' + chosen + '\n'
                if updated != original_env: write_private(folder / 'web.env', updated)
            except (OSError, ValueError):
                raise ValueError('The password is active in the persistent data volume, but bootstrap files could not be saved. Services were not restarted.') from None
            print(CREATION_TEXT[lang]['created'])
        elif result == 'CASTLINK_CREATION_CONFIGURED': print(CREATION_TEXT[lang]['configured'])
        else: raise ValueError('Room creation recovery did not initialize the setting')


def probe_origin(folder, state):
    n=state['network']; u=urlsplit(n['publicOrigin']); secure=n['mode']=='https'
    request={'scheme':'https' if secure else 'http', 'port':n['httpsPort'] if secure else n['httpPort'],
             'host':u.hostname, 'authority':u.netloc, 'buildId':state['release']['version']+'-'+state['release']['commit'][:12],
             'ca':'/data/server-origin-ca.pem' if secure and not state['publicHttps'] else None}
    for attempt in range(30):
        try:
            reply=compose(folder,state,['exec','-T','web','node','-e',READINESS_JS],stdin=json.dumps(request,separators=(',',':')))
            if reply.strip()!='CASTLINK_ORIGIN_READY': raise ValueError('Caddy origin readiness acknowledgement missing')
            return
        except ValueError:
            if attempt==29: raise ValueError('Caddy origin did not confirm the expected release with valid transport') from None
            time.sleep(2)


def issue_owner_access(folder, state, destination):
    """Explicit operator action: create a new protected, single-use platform invite."""
    destination = Path(destination)
    origin = state['network']['publicOrigin']
    expected = urlsplit(origin)
    if state.get('completed') is not True or expected.scheme != 'https':
        raise ValueError('Owner access requires a completed installation with an HTTPS origin')
    if not destination.is_absolute() or not destination.parent.is_dir():
        raise ValueError('Owner access output must be an absolute file in an existing directory')
    if destination.exists() or destination.is_symlink():
        raise ValueError('Owner access output already exists; it was not replaced. Choose a new private file')
    remote = '/data/.castlink-owner-access-' + uuid.uuid4().hex + '.txt'
    try:
        # The existing program preserves platform access_version unless the
        # explicit --revoke-all option is used. This command never supplies it.
        compose(folder, state, ['exec', '-T', 'web', 'node', '/app/scripts/super-admin-owner.mjs',
                               '--origin', origin, '--output', remote], timeout=60)
        with tempfile.TemporaryDirectory(prefix='.castlink-owner-access-', dir=destination.parent) as temporary:
            copied = Path(temporary) / 'invitation.txt'
            compose(folder, state, ['cp', 'web:' + remote, str(copied)], timeout=60)
            if copied.is_symlink() or not copied.is_file() or copied.stat().st_size > 2048:
                raise ValueError('Owner access export did not produce a regular bounded file')
            copied.chmod(0o600)
            try:
                text = copied.read_text(encoding='utf-8')
                link = urlsplit(text[:-1]) if text.endswith('\n') and text.count('\n') == 1 else None
                fragment = parse_qs(link.fragment, strict_parsing=True) if link else {}
                port = link.port if link else None
            except ValueError:
                raise ValueError('Owner access export has an invalid invitation format') from None
            access = fragment.get('access', [])
            if (not link or link.scheme != 'https' or link.hostname != expected.hostname
                    or (port or 443) != (expected.port or 443) or link.username or link.password
                    or link.path != '/super-admin' or link.query or set(fragment) != {'access'}
                    or len(access) != 1 or not re.fullmatch(r'csa2\.[A-Za-z0-9_-]{43}', access[0])):
                raise ValueError('Owner access export did not match the configured origin and invitation format')
            descriptor = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(descriptor, 'w', encoding='utf-8', newline='\n') as output:
                output.write(text); output.flush(); os.fsync(output.fileno())
    finally:
        try:
            compose(folder, state, ['exec', '-T', 'web', 'node', '-e',
                "require('node:fs').unlinkSync(process.argv[1])", remote], timeout=30)
        except ValueError:
            # Any residual copy stays in the protected application data volume;
            # its single-use credential still expires after fifteen minutes.
            pass
    print('Owner invitation saved to ' + str(destination) + '. Single use, expires in 15 minutes. Do not publish this file.')


def complete(folder, state, persist=True):
    for phase, predecessor in [('migrations', 'new'), ('seed', 'migrations')]:
        if state['databasePhase'] != predecessor: continue
        body = {key: state[key] for key in ('installationId', 'nodeId')}
        body.update(schemaVersion=1, phase=phase)
        result = compose(folder, state, ['exec', '-T', 'web', 'node', '/app/scripts/setup-database-v1.mjs'], stdin=json.dumps(body, separators=(',', ':')))
        if not bootstrap_ack(result, state, phase): raise ValueError('Database bootstrap acknowledgement missing or mismatched')
        state['databasePhase'] = phase
        if persist: write_private(folder / STATE, state)
    if persist: compose(folder, state, ['exec', '-T', 'web', 'node', '/app/scripts/postgres-migrate.mjs'])
    for attempt in range(30):
        try:
            compose(folder, state, ['exec', '-T', 'web', 'node', '-e', SETUP_JS]); break
        except ValueError:
            if attempt == 29: raise
            time.sleep(2)
    if state['network']['mode']=='https' and not state['publicHttps']:
        for attempt in range(30):
            try:
                ca=compose(folder,state,['exec','-T','caddy','cat','/data/caddy/pki/authorities/local/root.crt'])
                if '-----BEGIN CERTIFICATE-----' not in ca: raise ValueError('Local Caddy CA is not ready')
                compose(folder,state,['exec','-T','web','node','-e',"const fs=require('node:fs');fs.writeFileSync('/data/server-origin-ca.pem',fs.readFileSync(0),{mode:0o600});fs.chmodSync('/data/server-origin-ca.pem',0o600)"],stdin=ca)
                break
            except ValueError:
                if attempt==29: raise
                time.sleep(2)
    probe_origin(folder,state)
    state['readiness']='local-ingress-only' if state['network']['mode']=='proxy' else 'origin-verified'
    state['completed'] = True
    if persist: write_private(folder / STATE, state)


NETWORK_PROMPTS = {
 'ru': {'bindAddress':'IPv4 привязки Caddy', 'httpPort':'HTTP порт Caddy', 'httpsPort':'HTTPS порт Caddy',
        'iceTcpPort':'Медиа TCP порт', 'iceUdpPort':'Медиа UDP порт', 'turnUdpPort':'TURN UDP порт',
        'relayPortStart':'Первый UDP порт relay', 'relayPortEnd':'Последний UDP порт relay (1–1024 порта)',
        'invalid':'Недопустимое значение; повтори ввод', 'retry':'Проверь параметры и повтори настройку'},
 'en': {'bindAddress':'Caddy bind IPv4', 'httpPort':'Caddy HTTP port', 'httpsPort':'Caddy HTTPS port',
        'iceTcpPort':'Media TCP port', 'iceUdpPort':'Media UDP port', 'turnUdpPort':'TURN UDP port',
        'relayPortStart':'First relay UDP port', 'relayPortEnd':'Last relay UDP port (1–1024 ports)',
        'invalid':'Invalid value; try again', 'retry':'Check the values and repeat setup'},
 'zh-CN': {'bindAddress':'Caddy 绑定 IPv4', 'httpPort':'Caddy HTTP 端口', 'httpsPort':'Caddy HTTPS 端口',
        'iceTcpPort':'媒体 TCP 端口', 'iceUdpPort':'媒体 UDP 端口', 'turnUdpPort':'TURN UDP 端口',
        'relayPortStart':'Relay UDP 起始端口', 'relayPortEnd':'Relay UDP 结束端口（1–1024 个端口）',
        'invalid':'值无效，请重试', 'retry':'检查参数并重新设置'}
}


def quick_media_ip(origin):
    host = urlsplit(origin).hostname
    try:
        return str(ipv4(host))
    except ValueError:
        # Resolve the website's IPv4 only when it identifies a single server.
        # Multiple addresses or missing DNS need the operator's server address.
        try:
            addresses = {entry[4][0] for entry in socket.getaddrinfo(host, 443, socket.AF_INET, socket.SOCK_STREAM)}
            if len(addresses) == 1: return str(ipv4(addresses.pop()))
        except (OSError, ValueError): pass
        return None


def interactive(lang, mode='quick'):
    t = LANG[lang]; labels = NETWORK_PROMPTS[lang]
    def ask(key, default, numeric=False):
        while True:
            value = input(labels[key] + ' [' + str(default) + ']: ').strip() or default
            try:
                if numeric:
                    number = int(value)
                    if not 1 <= number <= 65535: raise ValueError()
                    return number
                ipv4(value); return value
            except ValueError: print(labels['invalid'])
    while True:
        try:
            netmode = (input(t['network'] + ' [https]: ').strip() or 'https') if mode == 'advanced' else 'https'
            default_origin = ('http' if netmode == 'http' else 'https') + '://127.0.0.1'
            origin = input(t['origin'] + ' [' + default_origin + ']: ').strip() or default_origin
            if mode == 'quick' and '://' not in origin: origin = 'https://' + origin
            media = quick_media_ip(origin) if mode == 'quick' else None
            if media is None: media = input(t['media'] + ' [127.0.0.1]: ').strip() or '127.0.0.1'
            default_tls = 'yes' if ipv4(media).is_global else 'no'
            public = ((input(t['tls'] + ' [' + default_tls + ']: ').strip().lower() or default_tls) in ('yes', 'y') if mode == 'advanced' else default_tls == 'yes') if netmode == 'https' else False
            n = {'mode': netmode, 'publicOrigin': origin, 'mediaIp': media, 'bindAddress': '127.0.0.1' if netmode == 'proxy' or ipv4(media).is_loopback else '0.0.0.0',
                 'httpPort': 8080 if netmode == 'proxy' else 80, 'httpsPort': 443, 'iceTcpPort': 7881, 'iceUdpPort': 7882, 'turnUdpPort': 3478,
                 'relayPortStart': 30000, 'relayPortEnd': 30031, 'trustedProxies': []}
            if mode == 'advanced':
                n['bindAddress'] = ask('bindAddress', n['bindAddress'])
                for key in ('httpPort','httpsPort','iceTcpPort','iceUdpPort','turnUdpPort','relayPortStart','relayPortEnd'):
                    n[key] = ask(key, n[key], numeric=True)
            if netmode == 'proxy': n['trustedProxies'] = [v.strip() for v in input(t['trust'] + ': ').split(',') if v.strip()]
            return validate_config({'setupMode': mode, 'publicHttps': public, 'network': n})
        except ValueError as error: print(t['error'] + ': ' + str(error) + '. ' + labels['retry'])


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('command', choices=['init', 'validate', 'render', 'start', 'status', 'check-updates', 'update', 'resume-update', 'rollback-update', 'updates', 'cleanup', 'cleanup-unregister', 'creation-password', 'recover', 'owner-access'])
    p.add_argument('--state-dir', type=Path, default=Path('castlink-install'))
    p.add_argument('--installation-id', help='Required installation identity for unattended cleanup/lifecycle')
    p.add_argument('--package', type=Path, help='Use an already downloaded package; update otherwise downloads the current public Linux release')
    p.add_argument('--auto-check', choices=['on', 'off'], help='With updates: enable or disable automatic update checks')
    p.add_argument('--config', type=Path, help='JSON configuration for noninteractive init/validate')
    p.add_argument('--advanced', action='store_true', help='Ask for custom networking, ports and certificates during init')
    p.add_argument('--room-creation-password-file', type=Path, help='With fresh init or creation-password: UTF-8 password file with no trailing newline; otherwise hidden confirmed terminal input')
    p.add_argument('--recovery-code-file', type=Path, help='With recover: private UTF-8 file containing the recovery code; otherwise hidden terminal input. Never pass the code as an argument.')
    p.add_argument('--owner-access-file', type=Path, help='With owner-access: new absolute protected invitation file (default: STATE/owner-access.txt)')
    p.add_argument('--lang', choices=list(LANG), default='ru')
    args = p.parse_args(argv); t = LANG[args.lang]; folder = args.state_dir.resolve(); package = (args.package or Path(__file__).resolve().parents[1]).resolve()
    if args.room_creation_password_file and args.command not in ('init', 'creation-password'):
        p.error('--room-creation-password-file requires init or creation-password')
    if args.recovery_code_file and args.command != 'recover':
        p.error('--recovery-code-file requires recover')
    if args.owner_access_file and args.command != 'owner-access':
        p.error('--owner-access-file requires owner-access')
    try:
        if args.command == 'validate':
            validate_config(json.loads(args.config.read_text()) if args.config else load_state(folder)); print(t['ready']); return 0
        if args.command in ('cleanup', 'cleanup-unregister'):
            with installation_lock(folder):
                state = load_state(folder)
                if args.installation_id != state['installationId']: raise ValueError('Retention installation identity mismatch')
                if args.command == 'cleanup-unregister': unregister_cleanup(folder, state)
                else: scheduled_cleanup(folder, state, args.lang)
            return 0
        if args.command == 'init':
            release = verify_package(package)
            c = json.loads(args.config.read_text()) if args.config else (load_state(folder) if (folder / STATE).exists() else interactive(args.lang, 'advanced' if args.advanced else 'quick'))
            creation_hash = None if (folder / STATE).exists() else read_creation_password_hash(args.room_creation_password_file, args.lang)
            folder.mkdir(parents=True, exist_ok=True, mode=0o700)
            with installation_lock(folder):
                require_no_pending_update(folder)
                state = init_state(folder, c, release, creation_hash); render(folder, state, state['release'])
        else:
            state = load_state(folder)
            if args.command in ('resume-update', 'rollback-update'):
                with installation_lock(folder):
                    state = load_state(folder)
                    (resume_update if args.command == 'resume-update' else rollback_update)(folder, state, args.lang)
                return 0
            if args.command == 'recover':
                recover_connection(folder, state, args.recovery_code_file, args.lang); return 0
            if args.command == 'owner-access':
                with installation_lock(folder):
                    require_no_pending_update(folder)
                    issue_owner_access(folder, load_state(folder), args.owner_access_file or folder / 'owner-access.txt')
                return 0
            if args.command == 'creation-password':
                initialize_creation_password(folder, state, args.room_creation_password_file, args.lang); return 0
            if args.command == 'updates':
                if args.auto_check: set_update_preferences(folder, args.auto_check == 'on')
                print(json.dumps(update_preferences(folder))); return 0
            if args.command == 'check-updates':
                candidate = check_updates(state['release'])
                print((UPDATE_TEXT[args.lang]['available'] + ': ' + candidate['version'] + ' (' + candidate['commitPrefix'] + ')') if candidate else UPDATE_TEXT[args.lang]['latest'])
                if candidate: print(UPDATE_TEXT[args.lang]['manual'])
                return 0
            if args.command == 'render':
                with installation_lock(folder):
                    state = load_state(folder)
                    render(folder, state, state['release'])
            elif args.command == 'status':
                print(public_status(state)); print(compose(folder, state, ['ps', '--format', 'json']))
                require_no_pending_update(folder)
                candidate = offer_update(folder, state, args.lang)
                if candidate:
                    print(t['stop'], flush=True)
                    with installation_lock(folder), downloaded_update(folder, candidate) as (downloaded, release):
                        state = load_state(folder)
                        if not state['completed']: raise ValueError('Finish the existing installation with start before updating')
                        apply_update(folder, state, downloaded, release, args.lang)
                return 0
            elif args.command in ('start', 'update'):
                with installation_lock(folder):
                    require_no_pending_update(folder)
                    state = load_state(folder)
                    if args.command == 'update' and not state['completed']: raise ValueError('Finish the existing installation with start before updating')
                    if args.command == 'update' and args.package is None:
                        candidate = check_updates(state['release'])
                        if not candidate: print(UPDATE_TEXT[args.lang]['latest']); return 0
                        print(t['stop'], flush=True)
                        with downloaded_update(folder, candidate) as (downloaded, release):
                            apply_update(folder, state, downloaded, release, args.lang)
                    elif args.command == 'start' and args.package is None and (folder / IMAGE_RECEIPT).exists():
                        # A network update stages its package temporarily. Restarts use
                        # the installed image set, never the caller's old archive.
                        image_receipt(folder)
                        render(folder, state, state['release'])
                        compose(folder, state, ['up', '-d', '--pull', 'never', '--wait', '--wait-timeout', '180'])
                        complete(folder, state)
                        finish_retention(folder, state, args.lang)
                    else:
                        release = verify_package(package)
                        if args.command == 'start' and release['commit'] != state['release']['commit']: raise ValueError('Use update for a different package version')
                        if args.command == 'update':
                            print(t['stop'], flush=True)
                            apply_update(folder, state, package, release, args.lang)
                        else:
                            load_images(package, release)
                            remember_images(folder, release)
                            render(folder, state, release)
                            state['completed'] = False; write_private(folder / STATE, state)
                            compose(folder, state, ['up', '-d', '--wait', '--wait-timeout', '180'])
                            complete(folder, state)
                            finish_retention(folder, state, args.lang)
                if args.command == 'start':
                    candidate = offer_update(folder, state, args.lang)
                    if candidate:
                        print(t['stop'], flush=True)
                        with installation_lock(folder), downloaded_update(folder, candidate) as (downloaded, release):
                            state = load_state(folder)
                            if not state['completed']: raise ValueError('Finish the existing installation with start before updating')
                            apply_update(folder, state, downloaded, release, args.lang)
        mode = state['network']['mode']
        if mode in ('http', 'proxy'): print(t[mode])
        if mode=='proxy' and state['completed']:
            message={'ru':'Локальный HTTP listener проверен; внешний HTTPS ещё не подтверждён','en':'Local HTTP ingress verified; external HTTPS has not been confirmed','zh-CN':'本地 HTTP 入口已验证；外部 HTTPS 尚未确认'}[args.lang]
            print(message + ': ' + state['network']['publicOrigin'])
        else: print(t['ready'] + ': ' + state['network']['publicOrigin'])
        return 0
    except (ValueError, OSError, KeyError, TypeError) as error:
        # Never echo Docker errors, stdin, environment, or secret-bearing configuration.
        print(t['error'] + ': ' + str(error), file=sys.stderr); return 1


if __name__ == '__main__': sys.exit(main())
