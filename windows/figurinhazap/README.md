# FigurinhaZap Windows 1.0.0

Windows 10 e 11 x64. Instalador NSIS com Electron, FFmpeg, FFprobe e yt-dlp incluídos.
A janela opaca de 320 × 400 unidades lógicas mostra QR, conexão e Novo QR Code.
Inicia a conexão automaticamente e restaura a sessão em `%APPDATA%/FigurinhaZap/session`.
Fechar a janela mantém o bot na bandeja. Use Sair no menu da bandeja para encerrar.
Novo QR arquiva a sessão anterior antes de criar outro pareamento.

Envie uma foto ou vídeo de até 7 segundos ao número conectado para receber uma figurinha.
Envie um link público do YouTube, Instagram, TikTok, Facebook, X ou Vimeo para baixar
um vídeo de até 45 MB. A disponibilidade depende do site e de suas restrições.
Não inclui IA nem remoção de fundo por modelos. Grupos ficam desativados.

Origem: componentes de `mateusfrmacedo/figurinhaZap` (commit registrado em SOURCE.md)
e conexão do ZapIA. O projeto macOS e os demais serviços permanecem independentes.

O instalador não possui assinatura Authenticode; o Windows pode mostrar o nome do
editor como desconhecido. O workflow valida a arquitetura, executa conversões reais,
testa a interface do executável empacotado e instala silenciosamente antes de publicar.
Os testes de interface usam um QR sintético e não vinculam uma conta real do WhatsApp.
