"""Package the clean, committed app build and managed release metadata."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
REPO = 'oneworkspacestudio/my-wardrobe'
RELEASE_FILES = {
    'wardrobe': ('MyWardrobe.exe', 'MyWardrobe.exe'),
    'wardrobe-contract': ('compatibility.json', 'docs/MyWardrobe/compatibility.json'),
    'wardrobe-guide': ('README.md', 'docs/MyWardrobe/guide.md'),
    'wardrobe-license': ('LICENSE', 'licenses/MyWardrobe-LICENSE.txt'),
    'wardrobe-notices': ('THIRD-PARTY-NOTICES.txt', 'licenses/MyWardrobe-THIRD-PARTY-NOTICES.txt'),
}

def serialize(value):
    return json.dumps(value, indent=2) + '\n'

def digest(data):
    return hashlib.sha256(data).hexdigest()

def output(*args):
    return subprocess.check_output(args, cwd=ROOT, encoding='utf-8').strip()

def render_notices(go):
    modules = output(go, 'list', '-deps', '-f', '{{with .Module}}{{.Path}}|{{.Version}}|{{.Dir}}{{end}}', './cmd/my-wardrobe')
    sections = ['My Wardrobe third-party software notices']
    def include(name, version, folder):
        texts = [p.read_text(encoding='utf-8', errors='replace') for p in sorted(folder.iterdir())
                 if p.is_file() and p.name.lower().startswith(('license', 'copying', 'notice'))]
        if not texts:
            raise ValueError(f'Missing legal notices for {name}')
        sections.append(name + ' ' + version + '\n\n' + '\n\n'.join(texts))
    include('Go', output(go, 'version'), Path(output(go, 'env', 'GOROOT')))
    for line in sorted(set(modules.splitlines())):
        if not line or line.startswith(REPO + '|'):
            continue
        name, version, folder = line.split('|', 2)
        include(name, version, Path(folder))
    for name in ('react', 'react-dom', 'scheduler', 'lucide-react'):
        path = ROOT / 'node_modules' / name
        include(name, json.loads((path / 'package.json').read_text())['version'], path)
    return '\n\n' + ('\n' + '-'*72 + '\n\n').join(sections) + '\n'

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--go', required=True)
    parser.add_argument('--exe', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    if output('git', 'status', '--porcelain'):
        raise ValueError('Package from clean committed release source')
    source = output('git', 'rev-parse', 'HEAD')
    compatibility = json.loads((ROOT / 'compatibility.json').read_text())
    version = compatibility['version']
    tag = 'v' + version
    executable = args.exe.resolve(strict=True)
    build = output(args.go, 'version', '-m', str(executable))
    if 'vcs.revision=' + source not in build or 'vcs.modified=false' not in build or 'GOOS=windows' not in build or 'GOARCH=amd64' not in build:
        raise ValueError('Build the exact clean committed Windows amd64 release executable')
    if output(str(executable), '--version') != version:
        raise ValueError('Executable version differs from the compatibility manifest')
    args.out.mkdir(parents=True, exist_ok=True)
    archive = args.out / 'MyWardrobe-windows-amd64.zip'
    app = {
        'id': 'wardrobe', 'name': 'My Wardrobe', 'version': version,
        'source': f'https://github.com/{REPO}/releases/tag/{tag}',
        'kind': 'process', 'package': 'wardrobe', 'executable': 'MyWardrobe.exe',
        'port': 9051, 'route': '/wardrobe', 'stripPrefix': True, 'health': '/healthz',
        'depends': ['accounts', 'drive'], 'oidc': True, 'callback': '/wardrobe/auth/callback',
        'args': ['--data', '${DATA}/wardrobe', '--listen', '127.0.0.1:${PORT}',
                 '--origin', '${ORIGIN}/wardrobe', '--no-browser'],
    }
    notices = render_notices(args.go).encode()
    packages = {}
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for key, (member, target) in RELEASE_FILES.items():
            data = executable.read_bytes() if key == 'wardrobe' else notices if key == 'wardrobe-notices' else (ROOT / member).read_bytes()
            z.writestr(member, data)
            packages[key] = dict(file=target, size=len(data), sha256=digest(data), asset=archive.name, member=member)
        z.write(ROOT / 'NOTICE', 'NOTICE')
        z.writestr('manifest.json', serialize(dict(schema=1, sourceCommit=source, version=version, app=app)))
    meta = dict(schema=2, integration=3, repository=REPO, tag=tag, apps=[app], packages=packages,
                minimumManager=compatibility['minimumWorkspaceVersion'],
                requiredCapabilities=compatibility['capabilities'])
    (args.out / 'workspace-update.json').write_text(serialize(meta), encoding='utf-8')
    source_zip = args.out / 'MyWardrobe-source.zip'
    subprocess.run(['git', 'archive', '--format=zip', '--prefix=my-wardrobe/', '-o', str(source_zip), source],
                   cwd=ROOT, check=True)
    names = (archive, source_zip, args.out / 'workspace-update.json')
    (args.out / 'SHA256SUMS').write_text(''.join(digest(f.read_bytes()) + '  ' + f.name + '\n' for f in names), encoding='utf-8')
    print(tag, digest(archive.read_bytes()))

if __name__ == '__main__':
    main()
