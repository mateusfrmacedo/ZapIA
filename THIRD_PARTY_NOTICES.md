# FigurinhaZap

O conversor em `bridge/src/stickers/media.ts` foi adaptado de
https://github.com/mateusfrmacedo/figurinhaZap.

MIT License

Copyright (c) 2026 Mateus Freitas

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


# yt-dlp e componentes de download

O recurso de download usa a distribuição Python (wheel) do [yt-dlp](https://github.com/yt-dlp/yt-dlp),
licenciada sob Unlicense. As dependências, incluindo yt-dlp-ejs e seus componentes MIT/ISC,
são instaladas junto com suas respectivas informações de licença e metadados de distribuição.
A lista original de componentes está em https://github.com/yt-dlp/yt-dlp/blob/master/THIRD_PARTY_LICENSES.txt.
Não é distribuído o executável PyInstaller do yt-dlp.

# rembg, U2Net e runtime de remoção de fundo

A remoção de fundo usa [rembg](https://github.com/danielgatis/rembg), MIT, Copyright (c) 2020 Daniel Gatis. A licença completa está em `rembg-service/LICENSE-rembg.txt`. A foto de teste `rembg-service/tests/animal.jpg` vem dos exemplos desse repositório e é usada para validar a remoção real.

O modelo U2Net é distribuído com o app, obtido da release oficial do rembg e verificado pelo checksum publicado. Código e modelo de origem: [U-2-Net](https://github.com/xuebinqin/U-2-Net), Apache License 2.0; licença em `rembg-service/LICENSE-U2Net.txt`. O pacote não usa o modelo BRIA padrão de outras configurações do rembg.

ONNX Runtime (MIT), Pillow, NumPy, SciPy, scikit-image e demais dependências são distribuídos com seus arquivos de licença nos respectivos pacotes e metadados Python. A inferência roda localmente no CPU e não envia fotos a serviços externos.
