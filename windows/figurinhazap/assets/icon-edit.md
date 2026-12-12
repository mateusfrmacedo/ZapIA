# Ícone do FigurinhaZap

Imagem enviada pelo usuário: IMG_7985.jpg. Novo desenho com a ferramenta integrada ImageGen, seguindo a referência; exportação e máscara arredondada do macOS com AppKit. O original pessoal não é incluído no projeto.

Prompt utilizado para a versão selecionada:

> Design a NEW polished minimalist macOS app icon closely following the attached visual reference. The reference is a very pale paper sticker with a small downward arrow and a folded bottom-right corner. Maintain that exact simple visual language, light gray palette, quiet flat look and folded-corner concept. Create a clean crisp near-vector design: almost-white matte paper face #F5F6F5, one small charcoal-gray downward arrow centered, subtle pale-gray curled paper corner at the lower right. The arrow should be a single elegant rounded stroke, not in a circle. The paper fold should be a smooth single curved crease, not multiple layered borders. NO heavy or double outline, NO gray frame, NO grain or noisy texture, NO metallic gradients, NO glass effect, NO outer drop shadow, NO text, NO letters, NO green color, NO extra symbols. Composition: square full-bleed 1024x1024 canvas filled edge to edge with the same very pale gray paper color. Do not draw an outer rounded-square border: the macOS rounded-square silhouette will be applied during icon export. The visible art is simply the small gray arrow centered on the pale paper, with a graceful folded sticker corner occupying the lower-right quarter. Make it feel like a refined native macOS utility icon, with the almost-flat lightness of the original attached reference.

Arquivos: `icon-source.png` (edição selecionada), `icon.png` (exportação para macOS), `icon.icns` (ícone do aplicativo). O README exibe `icon.png` e a captura real em `screenshot.png`.

Para reconstruir a exportação e o instalador:

```sh
swift scripts/export-icon.swift assets/icon-source.png assets/icon.png
./scripts/build-mac.sh
```
