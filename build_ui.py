"""Assemble index.html (one self-contained file) from src/.  Needs `npm install` in this folder first."""
import base64, subprocess, glob
read = lambda p: open(p, encoding='utf-8').read()
subprocess.run(['npx', 'esbuild', 'src/showroom.js', '--bundle', '--minify', '--format=iife', '--outfile=build/showroom.js', '--log-level=warning'], check=True)
fonts = ''
for family, pkg, weights in (('Orbitron', 'orbitron', (700, 900)), ('Rajdhani', 'rajdhani', (600, 700)), ('JetBrains Mono', 'jetbrains-mono', (500, 700)), ('Inter', 'inter', (400, 600))):
    for w in weights:
        data = base64.b64encode(open(f'node_modules/@fontsource/{pkg}/files/{pkg}-latin-{w}-normal.woff2', 'rb').read()).decode()
        fonts += f"@font-face{{font-family:'{family}';font-weight:{w};font-display:swap;src:url(data:font/woff2;base64,{data}) format('woff2')}}\n"
app = '\n'.join(read('src/' + n) for n in ('logic.js', 'audio.js', 'servers.js', 'ui.js', 'studio.js', 'drag.js'))
page = read('src/page.html')
for mark, text in (('/*FONTS*/', fonts), ('/*STYLE*/', read('src/style.css')), ('/*SHOWROOM*/', read('build/showroom.js')), ('/*APP*/', app)):
    assert mark in page and '</script' not in text, mark
    page = page.replace(mark, text, 1)
open('index.html', 'w', encoding='utf-8', newline='\n').write(page)
print('index.html', len(page.encode()) // 1024, 'kB')
