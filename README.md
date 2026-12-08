# duodither

Duotone + dithering no navegador — a mesma transformação do `duodither.py`, sem instalar nada.

O site é uma página estática (HTML + CSS + JS puro, zero dependências, zero build): você abre,
arrasta uma imagem e ajusta o padrão até ficar bom. Tudo roda na sua máquina — nenhum pixel sai
do navegador.

- **Demo:** https://josiaspires.github.io/duodither-web/
- **CLI incluído:** o script original está aqui, em [`duodither.py`](duodither.py), e o site gera
  o comando equivalente para cada ajuste.

![prévia do site](docs/preview.png)

## O que ele faz

Cada imagem passa pelo mesmo pipeline do script:

1. **cinza** — luminância ITU-R 601-2, a mesma conta do Pillow;
2. **normalização** — `autocontrast` cortando 1% das pontas do histograma;
3. **tom** — contraste, brilho e gamma;
4. **dithering** — três métodos:
   - **Bayer** — dithering ordenado com matriz 2×2, 4×4, 8×8 ou 16×16;
   - **Halftone** — retícula de pontos rotacionada (tamanho de célula e ângulo);
   - **Floyd** — difusão de erro de Floyd–Steinberg, com a mesma aritmética inteira do Pillow;
5. **duotone** — tudo vira só duas cores, com paletas prontas ou cores escolhidas a dedo.

Extras do site: paletas do Gruvbox Material, pixelização (pontos maiores), inversão, largura
final, comparação com o original (segurando o botão), atalhos (<kbd>D</kbd> baixa, <kbd>E</kbd>
recarrega o exemplo) e persistência dos ajustes no `localStorage`.

## Usar o site

```sh
git clone https://github.com/JosiasPires/duodither-web
cd duodither-web
python3 -m http.server 8000      # ou qualquer servidor estático
```

Abra <http://localhost:8000>. Também funciona abrindo o `index.html` direto (os scripts são
clássicos, não módulos, justamente para isso).

Publicar no GitHub Pages: mande o conteúdo da raiz para um repositório e ative Pages em
*Settings → Pages → Deploy from a branch → main / (root)*. Não precisa de build nem de Jekyll.

## Usar o script

```sh
pip install pillow numpy

./duodither.py foto.png saida.png
./duodither.py foto.png saida.png --method halftone --cell 6
./duodither.py foto.png saida.png --palette gruvbox-material --variant hard --accent yellow
./duodither.py foto.png saida.png --pixel 2 --contrast 1.3 --invert
```

| Controle no site | Flag do script |
| --- | --- |
| Método (Bayer / Halftone / Floyd) | `--method bayer\|halftone\|fs` |
| Esquema | `--palette default\|gruvbox-material\|gruvbox-material-light` |
| Fundo (variante) | `--variant hard\|medium\|soft` |
| Destaque | `--accent fg\|red\|orange\|yellow\|green\|aqua\|blue\|purple` |
| Escuro / Claro | `--dark "#rrggbb"` / `--light "#rrggbb"` |
| Matriz de Bayer | `--bayer-order 2` (4×4), `3` (8×8), `4` (16×16) |
| Célula | `--cell 6` |
| Ângulo | `--angle 45` |
| Pixelização | `--pixel 2` |
| Largura final | `--width 1200` |
| Contraste / Brilho / Gamma | `--contrast 1.3` / `--brightness 0.9` / `--gamma 1.4` |
| Inverter | `--invert` |

Para copiar o comando exato do que está na tela, use **copiar** no bloco *comando equivalente*.

## Estrutura

```
index.html                 página única (markup + controles)
assets/style.css           tema escuro, layout e estados
assets/dither.js           núcleo: pipeline, dithering e resample (JS puro, sem DOM)
assets/app.js              interface: arquivos, preview, download, CLI
duodither.py               script original (Pillow + numpy)
tests/compare_with_python.py  teste de paridade JS × Python
tests/render.mjs           roda o núcleo JS sobre os casos do teste
```

## Testes

O port foi validado pixel a pixel contra o script:

```sh
pip install pillow numpy
python3 tests/compare_with_python.py
```

Gera uma imagem sintética (gradiente, formas, grão), roda o `duodither.py` para 15 combinações de
parâmetros, roda o núcleo JS para as mesmas combinações e compara as saídas. O resultado esperado
é **0 pixels diferentes** em todos os casos, inclusive nos que passam por `--width` e `--pixel`
(o resample Lanczos replica o ponto fixo de 22 bits do Pillow). O mesmo teste roda no CI em
`.github/workflows/tests.yml`.

## Notas de implementação

- **Sem upload, sem servidor.** `File` → `createImageBitmap` → `ImageData` → canvas. O download é
  `canvas.toBlob('image/png')`.
- **Preview 1:1.** A prévia é processada na resolução de pixels da tela (considerando DPR) e
  redesenhada ao redimensionar, então o padrão aparece sem reamostragem.
- **Paridade primeiro.** Onde dava para copiar o Pillow, copiei: a conversão para cinza usa a
  mesma fórmula inteira, `autocontrast` reproduz o corte de histograma, o Floyd–Steinberg usa a
  aritmética de `tobilevel` (erro em inteiros, divisão truncada, limiar `> 128`) e o Lanczos usa
  coeficientes em ponto fixo. Isso é o que faz o site e o script darem o mesmo PNG.
- **Halftone sem `cos` por pixel.** A tela `t = (cos(uk) + cos(vk))/4 + 0,5` é expandida em
  tabelas de seno/cosseno — mesmo resultado, uma fração do custo.
- **Imagens grandes.** A entrada é limitada a 4096 px no maior lado para o preview; o download é
  gerado a partir da mesma fonte, com os ajustes aplicados em resolução cheia.

## Licença

Sem licença definida — todos os direitos reservados ao autor.
