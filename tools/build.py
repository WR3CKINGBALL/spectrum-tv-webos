"""Build the Spectrum TV webOS package (dist/<id>_<version>_all.ipk).

Assembles webOSUserScripts/userScript.js from the polyfills, shims and user script,
adds the armv7 esbuild binary for the helper server, and writes the .ipk
(an ar archive of debian-binary, control.tar.gz and data.tar.gz).

    python tools/build.py
"""
import io
import json
import os
import sys
import tarfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, 'app')
SRC = os.path.join(ROOT, 'src')
ESBUILD_ARM = os.path.join(ROOT, 'vendor', 'esbuild-linux-arm')
DIST = os.path.join(ROOT, 'dist')
NOW = int(time.time())


def read(path, mode='rb'):
    with open(path, mode) as f:
        return f.read()


def js_ascii(text):
    """Escape every non-ASCII character as \\uXXXX. webOS reads user scripts without a charset
    (as Latin-1), so a literal "⇧" would show up as "â‡§"."""
    out = []
    for ch in text:
        o = ord(ch)
        if o < 128:
            out.append(ch)
        elif o <= 0xFFFF:
            out.append('\\u%04x' % o)
        else:
            o -= 0x10000
            out.append('\\u%04x\\u%04x' % (0xD800 + (o >> 10), 0xDC00 + (o & 0x3FF)))
    return ''.join(out)


def user_script():
    parts = [
        ('core-js polyfills', os.path.join(SRC, 'vendor', 'core-js.min.js')),
        ('shims', os.path.join(SRC, 'shims.js')),
        ('keyboard', os.path.join(SRC, 'keyboard.js')),
        ('spectrumtv', os.path.join(SRC, 'userscript.js')),
    ]
    out = ['/* Spectrum TV user script, built ' + time.strftime('%Y-%m-%d %H:%M') + ' */']
    for name, path in parts:
        with open(path, 'r', encoding='utf-8') as f:
            code = f.read().strip()
        # each part is isolated so a crash in one (e.g. a polyfill) can't stop the rest
        out.append('/* ---- %s ---- */\ntry {\n%s\n} catch (e) { (window.__spxShimErrors = window.__spxShimErrors || []).push(%s + ": " + e); }'
                   % (name, code, json.dumps(name)))
    return js_ascii('\n'.join(out) + '\n').encode('ascii')


def app_files(app_id):
    """(relative path inside the app folder, bytes, mode) for everything we ship."""
    files = []
    for base, _dirs, names in os.walk(APP):
        for name in sorted(names):
            full = os.path.join(base, name)
            rel = os.path.relpath(full, APP).replace(os.sep, '/')
            mode = 0o755 if rel.endswith('.sh') else 0o644
            files.append((rel, read(full), mode))
    files.append(('webOSUserScripts/userScript.js', user_script(), 0o644))
    if not os.path.exists(ESBUILD_ARM):
        sys.exit('missing ' + ESBUILD_ARM + ' (see README: esbuild for linux-arm)')
    files.append(('server/esbuild', read(ESBUILD_ARM), 0o755))
    return sorted(files)


def tar_gz(entries):
    """entries: list of (arcname, bytes or None for a directory, mode)."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode='w:gz', format=tarfile.GNU_FORMAT) as tar:
        for name, data, mode in entries:
            info = tarfile.TarInfo(name)
            info.mtime = NOW
            info.uid = info.gid = 0
            info.uname = info.gname = 'root'
            info.mode = mode
            if data is None:
                info.type = tarfile.DIRTYPE
                tar.addfile(info)
            else:
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def ar(members):
    out = [b'!<arch>\n']
    for name, data in members:
        header = '%-16s%-12d%-6d%-6d%-8s%-10d`\n' % (name, NOW, 0, 0, '100644', len(data))
        out.append(header.encode('ascii'))
        out.append(data)
        if len(data) % 2:
            out.append(b'\n')
    return b''.join(out)


def main():
    info = json.loads(read(os.path.join(APP, 'appinfo.json'), 'r'))
    app_id, version = info['id'], info['version']
    prefix = './usr/palm/applications/' + app_id
    files = app_files(app_id)

    dirs = {'./usr', './usr/palm', './usr/palm/applications', prefix}
    for rel, _data, _mode in files:
        parts = rel.split('/')[:-1]
        for i in range(1, len(parts) + 1):
            dirs.add(prefix + '/' + '/'.join(parts[:i]))
    entries = [(d, None, 0o755) for d in sorted(dirs)]
    entries += [(prefix + '/' + rel, data, mode) for rel, data, mode in files]

    installed_kb = sum(len(d) for _r, d, _m in files) // 1024 + 1
    control = (
        'Package: %s\nVersion: %s\nSection: misc\nPriority: optional\nArchitecture: all\n'
        'Installed-Size: %d\nMaintainer: local\nDescription: Spectrum TV web player for webOS 4 (homebrew)\n'
        'webOS-Package-Format-Version: 2\nwebOS-Packager-Version: x.y.z\n' % (app_id, version, installed_kb)
    ).encode('ascii')

    ipk = ar([
        ('debian-binary', b'2.0\n'),
        ('control.tar.gz', tar_gz([('.', None, 0o755), ('./control', control, 0o644)])),
        ('data.tar.gz', tar_gz(entries)),
    ])
    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, '%s_%s_all.ipk' % (app_id, version))
    with open(out, 'wb') as f:
        f.write(ipk)
    us = next(d for r, d, _m in files if r == 'webOSUserScripts/userScript.js')
    print('built %s (%.1f MB, user script %d KB, %d files)' % (out, len(ipk) / 1e6, len(us) // 1024, len(files)))


if __name__ == '__main__':
    main()
