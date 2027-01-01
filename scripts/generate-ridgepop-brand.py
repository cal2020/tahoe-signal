from pathlib import Path
import subprocess
from PIL import Image
from tempfile import TemporaryDirectory
a=Path('assets/icon')
mark=(a/'ridgepop-mark.svg').read_text()
body=mark[mark.index('  <defs>'):mark.index('</svg>')]
defs=body[body.index('<defs>'):body.index('</defs>')+7]
art=body[body.index('</defs>')+7:]
inner=art[art.index('<path'):].strip()
# Opaque full-bleed icon, simplified at browser-tab scale; large retains approved mark.
simple='<path d="M5 45 26 13l13 19 6-10 14 23Z" fill="#d8f8ff"/><path d="M8 44 26 26l10 10 4-4 16 13H8Z" fill="#c5eb7d"/><path d="m39 8 2.5 7 7 2.5-7 2.5-2.5 7-2.5-7-7-2.5 7-2.5Z" fill="#fff" stroke="#24543e" stroke-width="1"/>'
svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><style>.s{display:none}@media(max-width:47px){.s{display:inline}.l{display:none}}</style>'+defs+'<rect width="64" height="64" fill="url(#pine)"/><g class="l">'+inner+'</g><g class="s">'+simple+'</g></svg>'
(a/'tahoe-icon.svg').write_text(svg+'\n')
# Maskable artwork remains inside the central safe circle; square has full bleed.
(a/'ridgepop-maskable.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'+defs+'<rect width="64" height="64" fill="url(#pine)"/><g transform="translate(8 8) scale(.75)">'+inner+'</g></svg>\n')
# High-contrast social preview, same wordmark and visual theme. No data or date that goes stale.
share='''<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#365f4c"/><stop offset="1" stop-color="#132d24"/></linearGradient><linearGradient id="trail" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#8db89d" stop-opacity=".22"/><stop offset="1" stop-color="#d8f8ff" stop-opacity=".02"/></linearGradient>'''+defs.replace('<defs>','').replace('</defs>','')+'''</defs>
<rect width="1200" height="630" fill="url(#bg)"/>
<g fill="none" stroke="#d8f8ff" stroke-opacity=".10" stroke-width="2.2"><path d="M-60 610C150 396 353 667 574 448S990 407 1260 149"/><path d="M-60 665C160 445 360 716 580 493S996 452 1260 195"/><path d="M-60 558C150 344 348 615 568 397S984 355 1260 98"/><path d="M-60 515C140 300 343 570 561 352S982 310 1260 53"/><path d="M-60 472C140 257 334 527 552 309S967 267 1260 10"/></g>
<path d="M0 630 175 535 310 584 563 385 675 474 754 409 936 550 1200 398V630Z" fill="url(#trail)"/>
<path d="M0 630 182 567 305 606 571 433 670 523 758 463 932 600 1200 450V630Z" fill="#d4f386" opacity=".075"/>
<g transform="translate(76 125) scale(3.02)">'''+art+'''</g>
<text x="292" y="265" fill="#f1f9f0" font-family="Manrope" font-size="126" font-weight="700" letter-spacing="-8">ridge<tspan fill="#cbea78" font-family="DM Sans" font-style="italic">pop</tspan></text>
<text x="301" y="319" fill="#def3e8" font-family="DM Sans" font-size="24" font-weight="700" letter-spacing="5">KNOW BEFORE YOU GO.</text>
<path d="M82 361h1036" stroke="#d8f8ff" stroke-opacity=".22"/>
<text x="82" y="420" fill="#fff" font-family="Manrope" font-size="34" font-weight="700">Roads. Snow. Mountains. Weather.</text>
<text x="82" y="466" fill="#c6dfcf" font-family="DM Sans" font-size="28">Plan better days in the mountains.</text>
<text x="82" y="550" fill="#cbea78" font-family="DM Sans" font-size="26" font-weight="700">ridgepop.com</text>
<g fill="#d8f8ff" opacity=".8"><path d="m1035 111 4 11 11 4-11 4-4 11-4-11-11-4 11-4Z"/><circle cx="1085" cy="167" r="4"/><circle cx="1005" cy="180" r="3"/></g>
</svg>'''
(a/'ridgepop-share.svg').write_text(share+'\n')
def render(svg, file, size=None):
 cmd=['inkscape',str(svg),'--export-type=png','--export-filename='+str(file)]
 if size:cmd+=['--export-width='+str(size),'--export-height='+str(size)]
 subprocess.run(cmd,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def opaque(svg,file,size=None):
 with TemporaryDirectory() as tmp:
  p=Path(tmp)/'tmp.png';render(svg,p,size);im=Image.open(p).convert('RGB');im.save(file,optimize=True)
opaque(a/'tahoe-icon.svg',a/'apple-touch-icon.png',180)
opaque(a/'tahoe-icon.svg',a/'ridgepop-192.png',192)
opaque(a/'tahoe-icon.svg',a/'ridgepop-512.png',512)
opaque(a/'ridgepop-maskable.svg',a/'ridgepop-maskable-512.png',512)
opaque(a/'ridgepop-share.svg',a/'ridgepop-share.png')
with TemporaryDirectory() as tmp:
 p=Path(tmp)/'small.svg';p.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'+defs+'<rect width="64" height="64" rx="13" fill="url(#pine)"/>'+simple+'</svg>')
 q=Path(tmp)/'small.png';render(p,q,192);im=Image.open(q).convert('RGBA');im.save(a/'favicon.ico',sizes=[(16,16),(32,32),(48,48)])
print('brand assets generated')
