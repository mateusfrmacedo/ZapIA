# ZapIA Terminal

Versão sem interface gráfica para **Windows, macOS e Linux**. Reutiliza o WhatsApp/Baileys, as figurinhas e o serviço de vídeo do ZapIA. A IA opcional de texto usa DeepSeek pelo OpenRouter, sem Qwen ou MLX. O app original de macOS, os instaladores e a sessão dele não são usados nem substituídos.

## Atalho de dois cliques no Mac

Depois de clonar a branch `terminal`, abra **Abrir ZapIA.command** pelo Finder. O Terminal abre, prepara as dependências locais se necessário e inicia o bot. O atalho precisa ficar na raiz da pasta clonada. Antes de abrir, tenha Node.js 24 LTS, Python 3.12, Git e FFmpeg/FFprobe instalados. No Homebrew, instale com `brew install ffmpeg-full`: o pacote `ffmpeg` normal pode não ter o encoder WebP necessário. O atalho encontra o pacote completo sozinho e não instala ferramentas globais nem pede senha de administrador.

Na primeira execução, o atalho cria um arquivo local `.env` se ainda não existir. Para usar IA, preencha `OPENROUTER_API_KEY` nesse arquivo e abra o atalho de novo: **DeepSeek já é o padrão**. Você pode criar um alias no Finder para acessar o atalho de outra pasta sem mover o arquivo original. Fechar o Terminal encerra o bot; no próximo uso ele reaproveita a sessão salva.

## Instalar

Pré-requisitos: Git, Node.js 22.13+ (recomendo 24 LTS), Python 3.10+ (recomendo 3.12) e FFmpeg com encoder `libwebp` + FFprobe no PATH. Não execute como administrador/root.

```sh
git clone --branch terminal https://github.com/mateusfrmacedo/ZapIA.git
cd ZapIA
npm --prefix bridge ci --ignore-scripts
npm --prefix bridge run build
```

Instale o serviço de vídeo em um ambiente isolado. O Python desse ambiente deve aparecer primeiro no PATH ou ser configurado em `ZAPIA_VIDEO_PYTHON`.

**Windows (PowerShell)**

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r video-service/requirements.txt
$env:ZAPIA_VIDEO_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
Copy-Item .env.example .env
```

**macOS / Linux**

Se estiver no macOS com Homebrew, rode `brew install ffmpeg-full` e `export PATH="$(brew --prefix ffmpeg-full)/bin:$PATH"` antes do modo manual. No Linux, use o pacote FFmpeg da distribuição com `libwebp`.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r video-service/requirements.txt
export ZAPIA_VIDEO_PYTHON="$PWD/.venv/bin/python"
cp .env.example .env
chmod 600 .env
```

Não sobrescreva um `.env` existente. Se quiser manter o caminho do Python entre terminais, configure `ZAPIA_VIDEO_PYTHON` no `.env` (caminho absoluto, entre aspas se tiver espaços). Em Windows só arquivos executáveis reais, não aliases da Microsoft Store.

## Verificar e parear

Da raiz do repositório, no mesmo terminal:

```sh
node --env-file=.env bridge/dist/cli.js doctor
node --env-file=.env bridge/dist/cli.js start
```

1. No **WhatsApp de teste**, abra **Aparelhos conectados → Conectar um aparelho** e escaneie o QR do terminal. Não compartilhe o QR.
2. Por padrão o bot **não responde ninguém**. No `.env`, autorize números de teste em `ZAPIA_ALLOWED_CHATS`, separados por vírgulas, com DDI e DDD. Para identificar um `@lid` (ID alternativo do WhatsApp), use `ZAPIA_SHOW_CHAT_IDS=1` temporariamente num terminal privado e peça ao contato de teste para mandar uma mensagem. O bot mostra o ID, não a mensagem, e só persiste mensagens de chats autorizados. Remova o ajuste depois.
3. Use Ctrl+C e rode `start` novamente para aplicar mudanças. A sessão fica em `~/.zapia/terminal/baileys-auth` e o contexto local em SQLite no mesmo diretório-pai (`ZAPIA_DATA_DIR` pode substituí-lo). Rode apenas uma instância por pasta e proteja as permissões e backups como credenciais.
4. Num chat privado autorizado, teste `ajuda`, uma foto com a legenda `figurinha` e `baixar LINK` de um vídeo público que você tem permissão para baixar. Os sites podem limitar downloads; não há garantia de disponibilidade de um link específico.

## IA opcional

Preencha **OPENROUTER_API_KEY** no `.env` local (ou no gerenciador de segredos da VPS). O modelo padrão é **[deepseek/deepseek-v4.1-flash-1214](https://openrouter.ai/deepseek/deepseek-v4.1-flash-1214)**. Só altere **OPENROUTER_MODEL** se quiser escolher outro modelo. Não cole a chave no WhatsApp nem no GitHub. A API pode cobrar por uso; sem chave só as funções de mídia e ajuda ficam ativas. O `doctor` não envia requisições nem valida a chave.

Ao habilitar IA, as mensagens de texto e parte do contexto recente dos chats autorizados seguem para o OpenRouter e seu provedor de modelo. A integração pede provedores sem coleta de dados; nem todo modelo é elegível. Informe as pessoas envolvidas. A mídia é processada localmente pelo FFmpeg/yt-dlp. Não há Auto-resposta em grupo, envio em massa, chatbot proativo, menus do app, remoção de fundo ou modelos MLX nesta versão.

O Baileys é um cliente não oficial. Use um número de teste e não automatize conversas sem consentimento. Para operação sem deixar o Mac/PC ligado, veja [VPS Linux com Docker Compose](terminal-docker.md).
