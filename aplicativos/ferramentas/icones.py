"""Gera os ícones dos aplicativos a partir de public/simbolo.png. Uso: python3 aplicativos/ferramentas/icones.py"""
from pathlib import Path
from PIL import Image
RAIZ = Path(__file__).resolve().parents[2]
AND = RAIZ / 'aplicativos/android/app/src/main/res'
IOS = RAIZ / 'aplicativos/ios/Sintonia/Assets.xcassets'
LOJA = RAIZ / 'aplicativos/loja'

def nitido(arquivo, lado=2048):
    """O desenho original tem 256 px: aumenta e refaz a borda, para não ficar embaçado em 1024 px."""
    img = Image.open(RAIZ / 'public' / arquivo).convert('RGBa').resize((lado, lado), Image.BICUBIC).convert('RGBA')
    r, g, b, a = img.split()
    a = a.point(lambda v: max(0, min(255, round((v - 128) * 3.2 + 128))))
    return Image.merge('RGBA', (r, g, b, a))

def icone(simbolo, lado, proporcao, fundo=(255, 255, 255, 255)):
    tela = Image.new('RGBA', (lado, lado), fundo)
    n = round(lado * proporcao)
    s = simbolo.resize((n, n), Image.LANCZOS)
    tela.alpha_composite(s, ((lado - n) // 2, (lado - n) // 2))
    return tela

def salvar(img, caminho, opaco=False):
    caminho.parent.mkdir(parents=True, exist_ok=True)
    (img.convert('RGB') if opaco else img).save(caminho, optimize=True)

claro, vazio = nitido('simbolo.png'), (0, 0, 0, 0)
for pasta, f in {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}.items():
    salvar(icone(claro, round(48 * f), .72), AND / f'mipmap-{pasta}/ic_launcher.png')
    salvar(icone(claro, round(108 * f), .46, vazio), AND / f'mipmap-{pasta}/ic_launcher_foreground.png')
    # ícone da notificação: só a forma, em branco
    forma = icone(claro, round(24 * f), .92, vazio)
    salvar(Image.merge('RGBA', [Image.new('L', forma.size, 255)] * 3 + [forma.getchannel('A')]), AND / f'drawable-{pasta}/ic_notificacao.png')
salvar(icone(claro, 640, .5, vazio), AND / 'drawable-nodpi/abertura.png')
salvar(icone(claro, 1024, .68), IOS / 'AppIcon.appiconset/icone-1024.png', True)
salvar(icone(claro, 480, .9, vazio), IOS / 'Simbolo.imageset/simbolo.png')
salvar(icone(claro, 512, .68), LOJA / 'play/icone-512.png')
salvar(icone(claro, 512, .5), RAIZ / 'public/icone-mascara-512.png', True)
