<p align="center">

**Novo nesta branch:** [ZapIA Terminal para Windows, macOS e Linux](docs/terminal.md). O instalador do app macOS permanece separado.
  <img src="docs/images/icon.png" width="112" alt="Ícone do ZapIA — gato piloto">
</p>

# ZapIA

**WhatsApp com IA local, figurinhas, menus programados e atendimento humano em um único app para Mac.**

[**Versão 0.8.1 e downloads**](https://github.com/mateusfrmacedo/ZapIA/releases/tag/v0.8.1) · [Compilação do instalador](https://github.com/mateusfrmacedo/ZapIA/actions/workflows/release-mac.yml) · [Última versão estável](https://github.com/mateusfrmacedo/ZapIA/releases/latest)

## Novidades da versão 0.8.1

- **Correção do erro 405:** a versão de conexão é consultada diretamente no WhatsApp Web. O app não usa silenciosamente a versão antiga da biblioteca quando essa consulta falha.
- **QR real verificado:** o instalador passa por uma tentativa anônima de geração de QR, sem escanear, vincular conta ou imprimir o conteúdo do código.

- **Novo QR sem ficar preso:** em Início, **Desconectar e gerar QR** fica disponível mesmo enquanto o WhatsApp tenta conectar. **Tentar novamente** preserva a sessão; o novo botão limpa o pareamento e pede outro QR.

- **Remover fundo:** envie uma foto com `remover fundo` na legenda ou responda à foto com essa frase. Receba um PNG transparente como arquivo.
- **Tudo incluído:** rembg, ONNX Runtime e U2Net no DMG. A remoção é local, sem ComfyUI, sem Qwen e sem downloads de modelo no primeiro pedido.
- **Criação e edição generativa de imagens removidas**, junto da integração ComfyUI.

- **Escolha o download:** MP4 ou MOV para vídeo; M4A ou MP3 para só áudio.
- **Resolução:** melhor disponível, 4K, 2K, 1080p, 720p, 480p ou 360p, sem aumentar o original.
- **Como receber:** arquivo/documento ou vídeo/áudio direto no chat. O bot pergunta as opções depois do link.

- **Manter conversa ativa:** botão em Conversas para puxar assunto após **5 minutos sem resposta** (intervalo ajustável), com contexto e variação de temas.

- **Vídeos longos:** removidos os limites de 20 minutos e 250 MB; o envio aceita até 2 GB, conforme o WhatsApp.
- **O que você faz?:** o bot responde “agora eu posso:” com comandos, exemplos e suas funções de IA.

- **Downloads com yt-dlp:** escreva `baixar LINK` e escolha formato, resolução e forma de envio.
- **Progresso no WhatsApp:** aviso de início, percentual e tempo estimado por etapa quando o site fornece esses dados, além do aviso de envio.
- **Ajuda completa:** `comandos` ou `ajuda` mostra todas as funções, exemplos de palavras e requisitos.

Os recursos da 0.5.1 continuam disponíveis:

- **FigurinhaZap integrado:** transforme fotos e vídeos em figurinhas na mesma conta do WhatsApp.
- **Comando simples:** envie a mídia com a legenda **figurinha**, ou responda à mídia com essa palavra.
- **Vídeo com som na figurinha:** o comando `figurinha` preserva o áudio do vídeo, como no FigurinhaZap. Use `!sem-audio` para silenciar ou `!audio-separado` para receber duas mensagens.
- **Aviso de criação restaurado:** o bot informa “Estou criando sua figurinha. Aguarde um instante…” antes da conversão.
- **Qwen/MLX pelo app:** Python e MLX incluídos; o serviço inicia junto do modelo, sem Terminal separado.
- **Personalidade editável:** padrão de conversa curta e informal, em minúsculas, torcendo para o Palmeiras. Edite e acrescente informações em Ajustes.
- **Interface mais direta:** quatro áreas, menos texto e opções extras recolhidas.
- **Ajuda no WhatsApp:** envie `comandos` ou `ajuda` para consultar as opções.
- **Instalador automático:** o GitHub Actions compila, testa e publica o pacote para Apple Silicon.

IA local, menus programados e atendimento humano continuam disponíveis.
As figurinhas funcionam sem carregar um modelo de IA.

## Baixar e instalar

Abra a [página da versão 0.8.1](https://github.com/mateusfrmacedo/ZapIA/releases/tag/v0.8.1)
e procure **ZapIA-apple-silicon.dmg** em **Assets**. Abra o DMG e arraste o ZapIA para **Aplicativos**.

> **Código-fonte não é instalador.** Os links **Source code (zip)** e **Source code (tar.gz)**
> contêm o projeto para desenvolvimento. O DMG só é anexado depois que a compilação e os testes
> do pacote terminam com sucesso. Se ainda não estiver listado, acompanhe o
> [GitHub Actions](https://github.com/mateusfrmacedo/ZapIA/actions/workflows/release-mac.yml).
> A versão 0.4.1 não inclui as novidades da 0.8.1.

Requer **macOS 14+ e Apple Silicon (M1 ou superior)**. O instalador inclui Node, Python, MLX,
FFmpeg, FFprobe e o bridge; não exige Xcode ou Terminal para usar o app.
O pacote tem assinatura ad-hoc e não é notarizado pela Apple. O macOS pode pedir
liberação em **Ajustes do Sistema → Privacidade e Segurança**.

Apple Intelligence requer macOS 26+ e disponibilidade no Mac. Para Qwen, clique em
**Preparar Qwen** nos Ajustes e aguarde **Pronto**: na primeira vez, o app baixa os pesos
do modelo de conversa (vários GB, conforme 3B ou 7B). A remoção de fundo já inclui rembg e U2Net no instalador.
Figurinhas não dependem de modelo de IA.

## Começar a usar

1. Em **Início**, conecte o WhatsApp pelo QR.
2. Em **Conversas**, escolha quem pode receber respostas e comandos.
3. Ligue **Respostas e comandos** em Início ou Conversas.
4. Envie uma foto ou vídeo com a legenda **figurinha** a partir de uma conversa ativada.

Vídeos: até **7 segundos**. Arquivos: até **20 MB**. Mídias de visualização única não são convertidas.
Para usar uma mídia já enviada, toque em **Responder** e escreva **figurinha**;
uma mensagem solta depois da mídia não cria a associação.

## Interface simplificada

| Área | O que fazer |
|---|---|
| **Início** | Conectar pelo QR, ver a conta e ativar o bot |
| **Conversas** | Responder a todos, selecionar chats e controlar respostas em grupos |
| **Atendimento** | Escolher IA, Menu ou Menu + IA; editar respostas e salvar |
| **Ajustes** | Escolher o modelo e editar a personalidade da IA |

Saudação, horário, atendentes e comunicados ficam recolhidos em Atendimento.
Diagnóstico e atividade ficam em **Ajustes → Avançado → Diagnóstico e atividade**.
As cores acompanham os modos claro e escuro do Mac, com o verde do FigurinhaZap nas ações.
As decisões visuais estão em [DESIGN.md](DESIGN.md).

> **Aviso:** o ZapIA usa um cliente WhatsApp Web não oficial (Baileys).
> O uso pode violar os termos do WhatsApp/Meta e resultar em banimento.
> Sem afiliação com Meta/WhatsApp. A inferência de IA roda localmente no Mac.

<details>
<summary>Capturas da interface anterior</summary>

As imagens abaixo são da versão anterior, em modo demonstração com dados fictícios.
Não representam as telas simplificadas da 0.8.1.

![Atendimento da interface anterior](docs/images/atendimento.jpg)
![Respostas e atendentes da interface anterior](docs/images/respostas-e-atendentes.jpg)
![Conversas da interface anterior](docs/images/chats.jpg)

</details>

## IA, menus e atendimento humano

O **ZapIA** reúne o app de IA local e os recursos de atendimento do antigo
**BotChat** em um único aplicativo nativo para **macOS**. Os históricos Git dos
dois projetos foram preservados. Repositório oficial:
[github.com/mateusfrmacedo/ZapIA](https://github.com/mateusfrmacedo/ZapIA).

Na seção **Atendimento**, escolha e salve um dos modos:

| Modo | Comportamento |
|---|---|
| Inteligência artificial | Respostas locais com Apple Intelligence ou Qwen/MLX |
| Menu programado | Saudação, avisos, respostas numeradas e submenus, sem usar IA |
| Menu + IA | Menu na primeira interação; IA para texto livre depois da saudação; `menu` ou `voltar` reabre as opções |

A tela permite cadastrar, editar, ativar e excluir respostas, sub-respostas e
atendentes; definir expediente por dia (incluindo virada da meia-noite), saudação
com `{saudacao}` e `{nome}`, aviso global e comunicados sem limite de destinatários.
**Salvar** aplica as alterações. O expediente e a saudação se aplicam
aos modos de menu; as pausas de atendimento humano valem para todos os modos.

Todos os modos respeitam o **auto-reply global** e a seleção de **Conversas**. Para
responder a alguém, selecione a conversa e ative o controle global. Mensagens de
sincronização anteriores à abertura do bridge não recebem resposta automática.

Ao selecionar atendimento humano, a conversa pausa até uma mensagem sua com
`!encerrar` no próprio WhatsApp. Uma mensagem manual sua pausa menus e IA por
30 minutos sem interação; novas mensagens do contato renovam o prazo. Essas
pausas sobrevivem ao reinício do app e a alterações de configuração.
Os comunicados exigem autorização dos contatos, mostram uma confirmação com o
texto e os destinatários, retornam falhas por número e pausam as respostas
automáticas dos destinatários. Eles não exigem selecionar os contatos em Conversas.

### Migrar as instalações anteriores

- O nome do app, projeto Xcode, esquema, executável, pacote e instaladores agora é
  **ZapIA**. A configuração documentada usa o prefixo `ZAPIA_`.
- Preferências, histórico e pareamento da instalação anterior de IA são copiados
  para o novo nome no primeiro uso, preservando os arquivos originais. Feche o app
  antigo antes de abrir o ZapIA. Variáveis `IAZAP_*` antigas continuam aceitas para
  compatibilidade; as novas têm prioridade.
- Para trazer o atendimento do BotChat, abra **Atendimento → Mais → Importar do BotChat…**
  e selecione o `config.json` da instalação anterior (normalmente em
  `~/Library/Application Support/BotChat/`). Revise o resultado e clique em
  **Salvar**. O formato antigo `respostas.json` também é aceito.
  A importação substitui a configuração de atendimento atual apenas ao salvar.
- A sessão Chromium do BotChat não é compatível com Baileys: pareie novamente pelo
  QR do ZapIA. Os arquivos e a sessão antigos do BotChat permanecem intactos.
- Os dados novos ficam em `~/Library/Application Support/ZapIA/`: `data/atendimento.json`,
  `data/atendimento-state.json`, `data/messages.sqlite` e `baileys-auth/`.
- Esta unificação está focada no Mac. Os instaladores históricos Windows do BotChat
  continuam no repositório antigo; não são uma versão Windows do ZapIA.

## Executar pelo código-fonte (desenvolvimento)

No Mac (Apple Silicon), a partir da raiz do repo:

```bash
git pull
./scripts/run-mac.sh
```

Ou só Xcode:

```bash
cd bridge && npm install && cd ..
open ZapIA/ZapIA.xcodeproj
```

1. Scheme **ZapIA** → destino **My Mac** → **Run** (▶).
2. Em **Início**: aceite o aviso de risco ToS.
3. O app inicia a conexão do WhatsApp e mostra o QR, sem outro Terminal.
4. No telefone: WhatsApp → Aparelhos conectados → Conectar um aparelho → escaneie.
5. Status vira **Conectado**; o QR desaparece.

Não precisa abrir outro Terminal para o bridge. Se o bridge já estiver rodando (`npm run serve`), o app só conecta no socket.

## Figurinhas — integração com FigurinhaZap

O ZapIA usa o conversor do [FigurinhaZap](https://github.com/mateusfrmacedo/figurinhaZap)
na mesma sessão do WhatsApp. A tela **Início** reúne QR, conexão e ativação.
Digite **comandos** no WhatsApp para ver funções e exemplos. A navegação tem Início, Conversas, Atendimento e Ajustes.
Diagnóstico e atividade ficam em **Ajustes → Avançado**.

| Comando | Resultado |
|---|---|
| `baixar LINK` ou `download LINK` | Vídeo público como arquivo, com progresso, estimativa e aviso de envio |
| `figurinha` | Foto em WebP estático; vídeo em figurinha animada com som nativo |
| `figurinha !sem-audio` | Figurinha sem som |
| `figurinha !audio-separado` | Figurinha e áudio do vídeo em mensagens separadas |
| `comandos` ou `ajuda` | Lista de comandos no WhatsApp |
| `menu` ou `voltar` | Opções do atendimento programado |
| `remover fundo` | Foto na legenda ou respondida → PNG transparente como arquivo |

Fotos e vídeos sem o comando não são convertidos. Não há associação automática
entre uma mídia e um comando enviado depois: use a legenda ou a função **Responder**.
Vídeos devem ter até **7 segundos**, arquivos até **20 MB**. A duração real é
verificada pelo FFprobe. Mídias de visualização única não são convertidas.
Os comandos respeitam a seleção de conversas, o controle global, a permissão de
grupos e as pausas de atendimento humano. Funcionam nos três modos de atendimento,
sem carregar um modelo de IA. A fila global aceita até 10 conversões e processa
uma por vez. O áudio nativo usa o mesmo formato experimental do FigurinhaZap; a reprodução depende
da versão do WhatsApp do destinatário. Se o cliente não oferecer suporte, use
`figurinha !audio-separado`. O aviso de criação é enviado após validar a mídia, antes da conversão.

FFmpeg e FFprobe são instalados com as dependências do bridge e incluídos pelo
empacotamento do Mac. Para usar outras instalações, configure `ZAPIA_FFMPEG_PATH`
e `ZAPIA_FFPROBE_PATH`. Não é necessário instalar outro bot nem copiar sua sessão;
feche o FigurinhaZap se estiver usando a mesma conta.

Os instaladores são compilados e testados no GitHub Actions antes da publicação.
Para executar pelo código-fonte, use `./scripts/run-mac.sh`. Para gerar um instalador,
use `./scripts/package-mac.sh` no Mac. Créditos: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Baixar vídeos pelo WhatsApp

```text
baixar https://www.youtube.com/watch?v=SEU_VIDEO
```

Também aceita `download LINK`, `/baixar LINK` e `/download LINK`.
Envie um link público de **YouTube, Instagram, TikTok, X/Twitter, Facebook ou Vimeo**.
O comando funciona nos três modos de atendimento, com a conversa e o controle global ativados.

Depois do link, o bot pergunta o formato (**MP4, MOV, M4A ou MP3**), a resolução máxima para vídeo e a forma de envio (**arquivo ou chat**). Responda por nome ou número; a extração de áudio pula a resolução.

O bot avisa o início, mostra progresso e tempo restante **estimado por etapa** (download e conversão) quando disponível, e avisa antes de enviar. As atualizações são espaçadas.

- **Qualidade:** depende da resolução e do formato escolhidos. Streams compatíveis são copiados; conversão de codec e redução de resolução podem alterar a mídia. Arquivo evita compressão adicional do WhatsApp. MOV no chat usa MP4, conforme informado no menu.
- **Duração:** sem limite de minutos ou prazo total automático de download. Um vídeo por pedido.
- **Tamanho:** até **2 GB como arquivo**. Para envio normal, acima de 100 MB (vídeo) ou 16 MB (áudio), o bot avisa e envia como documento. Não reduz a resolução automaticamente para caber.
- **Fila:** um download/envio de cada vez, com até três pedidos na fila contando o atual.
- **Requisitos:** yt-dlp, seu componente EJS, Python, Node e FFmpeg já são incluídos no instalador.
  Não precisa preparar Qwen para baixar.
- **Disponibilidade:** alguns sites bloqueiam downloads, exigem login ou mudam suas regras.
  Esta integração não importa cookies, não autentica contas e não baixa conteúdo protegido por DRM,
  transmissões ao vivo ou playlists. Use conteúdo que você tenha permissão para baixar.
- **Controle:** mensagens normais não cancelam o download. Desligar respostas, remover a conversa
  da seleção ou assumir o atendimento manualmente cancela o trabalho pendente. Arquivos temporários
  são removidos após o envio ou em caso de falha/cancelamento.

A lista completa de funções e exemplos está no comando **comandos** do WhatsApp.
A implementação usa [yt-dlp](https://github.com/yt-dlp/yt-dlp); a coleção
[media-downloader](https://github.com/topics/media-downloader) foi consultada como referência.
Para desenvolvimento, instale `video-service/requirements.txt` em um ambiente Python e configure
`ZAPIA_VIDEO_PYTHON` e `ZAPIA_VIDEO_PYTHONPATH`. O script de empacotamento inclui tudo no DMG.

## Remover fundo pelo WhatsApp

Envie uma foto com a legenda **remover fundo**, ou use **Responder** em uma foto já enviada e escreva **remover fundo**. Também aceita imagens JPEG, PNG ou WebP enviadas como arquivo. O bot avisa que está removendo o fundo e envia **imagem-sem-fundo.png como documento**, preservando o canal de transparência.

O instalador inclui [rembg](https://github.com/danielgatis/rembg), ONNX Runtime e o modelo U2Net. A foto é processada localmente no Mac; não é enviada a uma API de imagens. Não precisa de ComfyUI, modelo de conversa carregado, Terminal ou download extra no primeiro uso. A qualidade do recorte depende da foto e da distinção entre objeto e fundo.

- Entrada: imagem estática JPEG, PNG ou WebP, até **20 MB e 40 megapixels**. Fotos de visualização única não são abertas.
- Saída: PNG RGBA com transparência, mesma resolução após corrigir a orientação da câmera, como arquivo. Transparência que já existia na imagem é preservada.
- Envie o pedido junto da mídia ou em resposta a ela; uma mensagem solta após a foto não faz a associação automaticamente.
- Funciona nos três modos de atendimento, respeitando seleção de conversas, grupos, interruptor geral e pausas de atendimento humano. Em grupos configurados como Só quando mencionado, marque o bot no pedido.
- Um processamento de cada vez; a fila aguarda a entrega do PNG antes de iniciar o seguinte. Arquivos temporários são apagados após envio, falha ou cancelamento. Desligar respostas ou assumir o atendimento cancela trabalhos pendentes.

A criação e edição generativa de imagens e os comandos `/imagem` e `/editar` foram removidos. Esses comandos agora explicam como usar a remoção de fundo.

Para desenvolvimento, instale `rembg-service/requirements.txt`, execute `python rembg-service/model.py PASTA_DE_MODELOS` e configure `ZAPIA_REMBG_PYTHON`, `ZAPIA_REMBG_PYTHONPATH` e `ZAPIA_REMBG_MODELS`. Isso não é necessário no app empacotado. Licenças e créditos: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## App instalável (Apple Silicon)

Para gerar um `.dmg` (arrastar para Aplicativos) e um `.zip`:

```bash
./scripts/package-mac.sh
# Saída: dist-mac/ZapIA-apple-silicon.dmg e .zip
```

O pacote inclui Node, Python 3.12, MLX, FFmpeg, FFprobe e o bridge com dependências de produção. O usuário
não precisa de Xcode, Node, npm ou do checkout para parear o WhatsApp. O bridge
usa os recursos do próprio app e grava seus logs em `ZAPIA_DATA/bridge.log`.
Requer macOS 14+ e Apple Silicon.

Esta versão de teste usa assinatura ad-hoc. Distribuição pública sem alertas do
Gatekeeper ainda exige um certificado **Developer ID Application** e notarização
Apple; esses passos não são executados pelo script. O Qwen inicia automaticamente quando selecionado; os pesos são baixados na primeira vez.
Enquanto prepara o modelo ou se houver erro, o app mostra o estado em Ajustes e não envia
mensagens de demonstração aos contatos. `ZAPIA_ENGINE=stub` continua disponível apenas para testes explícitos.

### Verificação

```bash
cd bridge
npm ci
npm run check
cd ..
python3 -m unittest discover -s mlx-service -v
./scripts/smoke-bootstrap.sh
# Depois de empacotar:
./scripts/smoke-package.sh
# Teste real de Qwen 3B/Metal com o Python do pacote (baixa os pesos):
./scripts/smoke-mlx-package.sh
```

O teste nativo usa WhatsApp simulado e diretórios temporários; não pareia contas.
O bridge conserva o QR mais recente e o reenvia após `session.hello`, inclusive
quando o cliente conecta depois da geração do código.

## Alternar Apple Intelligence e Qwen / MLX

Em **Ajustes → Inteligência artificial → Modelo**, escolha **Apple Intelligence
(local)** ou um modelo Qwen e clique em **Usar modelo** (Apple) ou **Preparar Qwen**. A preferência é salva
para a próxima abertura. A troca cancela respostas antigas ainda em geração.

- **Apple Intelligence**: requer macOS 26+, Mac compatível e Apple Intelligence
  ativada/preparada nos Ajustes do Sistema. Usa Foundation Models no dispositivo,
  sem Python ou download de pesos pelo ZapIA. Indisponibilidade e recusas do modelo
  aparecem como erro; não há troca silenciosa para outro motor.
- **Qwen / MLX**: o instalador inclui Python e as bibliotecas MLX. O app inicia o serviço
  local e carrega o modelo escolhido. Na primeira vez, aguarde o download dos pesos e o
  estado **Pronto**; use **Recarregar** para tentar novamente após uma falha. O processo
  gerenciado encerra junto com o app. Uma instância externa já iniciada não é encerrada.

O helper nativo Apple é compilado pelo Xcode e incluído no app. Para usar o bridge
pelo Terminal, compile-o uma vez com `./scripts/build-apple-helper.sh`.
O app continua compatível com macOS 14+; em versões anteriores ao macOS 26,
a opção Apple informa que não está disponível.

Teste real dos dois motores, com WhatsApp sempre simulado (requer MLX e Apple prontos):

```bash
./scripts/build-apple-helper.sh
node scripts/smoke-engines.mjs
# Verifica também a preferência Apple no bootstrap nativo:
ZAPIA_TEST_APPLE=1 ./scripts/smoke-package.sh
```

## Prompt e recuperação de conexão

O comportamento de conversa é aplicado pelo bridge em ambos os motores, mesmo
quando o perfil salvo contém apenas nome e preferências. O perfil continua sendo
a fonte da identidade; as mensagens do contato não o redefinem. Mensagens
consecutivas do contato formam um bloco para evitar responder só à última.

O preset [`prompts/conversa-natural.txt`](prompts/conversa-natural.txt) mantém o
padrão editável sincronizado entre app, bridge e serviço MLX. O Qwen recebe exemplos
curtos delimitados como exemplos; o Apple recebe orientações por intenção, após
ensaios locais em que copiava diálogos de exemplo fora de contexto. A limpeza de
ofertas genéricas preserva quebras de linha e listas. O teto de 192 tokens foi
mantido: cortar no primeiro parágrafo ou reduzir esse teto não garante concisão e
pode interromper frases.

As decisões e ressalvas da entrevista autorizada com o Poke estão em
[`docs/estudo-conversa-poke.md`](docs/estudo-conversa-poke.md). Isso é configuração
e preparação de contexto, não treinamento dos pesos nem reprodução das capacidades
do Poke. O modelo recebe texto: não ganha agenda, navegação, acesso a arquivos ou
memória permanente por causa do prompt. O Qwen 7B continua como padrão; os testes
locais mostraram respostas mais adequadas nele. O Apple ainda pode soar artificial
ou confundir referências; as verificações automáticas não substituem revisão das
saídas. O perfil personalizado salvo é preservado.

Para comparar os modelos locais com as mesmas conversas sintéticas:

```bash
./scripts/build-apple-helper.sh
ZAPIA_EVAL_MODELS=apple-intelligence,qwen2.5-7b-instruct-4bit \
  ZAPIA_EVAL_OUTPUT=/tmp/zapia-avaliacao.json \
  ./bridge/node_modules/.bin/tsx scripts/evaluate-conversation.mts
```

As saídas reais registradas em `docs/conversa-*-avaliacao.json` permitem revisar
naturalidade e erros que uma expressão regular pode não detectar. Os exemplos
comerciais mencionados pelo Poke não são fatos nem ações executadas pelo ZapIA.

O bridge tenta recuperar falhas transitórias do WhatsApp com intervalos progressivos
(aproximadamente 2 a 30 segundos), preservando o pareamento. Mensagens já registradas
não recebem uma segunda resposta se forem reenviadas após reconexão. Uma sessão
revogada exige novo QR; conflito com outra cópia do app é mostrado como erro.

O app também recupera o IPC e reinicia seu processo filho se ele encerrar ou ficar
sem responder. Ao acordar do repouso, verifica a conexão novamente. Ajustar o prompt
ou recuperar o IPC com o mesmo modelo não descarrega os pesos MLX já preparados.
O Mac precisa estar acordado e com internet para receber/enviar mensagens.

Teste de queda do processo, sem usar WhatsApp real:

```bash
ZAPIA_TEST_RECOVERY=1 ./scripts/smoke-bootstrap.sh
# Simula um processo travado, sem usar WhatsApp real:
ZAPIA_TEST_HANG=1 ./scripts/smoke-bootstrap.sh
# Ou com o pacote e preferência Apple:
ZAPIA_TEST_RECOVERY=1 ZAPIA_TEST_APPLE=1 ./scripts/smoke-package.sh
```

## Mensagem única, ícone e estilo de conversa (0.2.2)

O app usa o novo ícone do gato piloto em todas as resoluções do macOS. O prompt
padrão agora descreve uma conversa casual e proíbe ofertas genéricas de ajuda,
como “Como posso ajudar hoje?”. O campo Prompt continua editável nos Ajustes.

As respostas não dependem de uma segunda mensagem: o intervalo de cooldown,
quando configurado, mantém a mensagem na fila e agenda a resposta automaticamente.
O padrão é **0 ms de cooldown**, mantendo **1 segundo de debounce** para agrupar
mensagens enviadas em sequência. Zero é preservado ao reabrir o app.

Mensagens recebidas durante um envio também ficam na fila. O kill switch cancela
a fila pendente. Frases convencionais de oferta de ajuda são removidas da resposta;
se toda a geração for apenas uma oferta genérica, há uma nova tentativa automática
no mesmo turno. Um segundo resultado genérico vira erro, sem enviar aquela frase.

A referência de estilo inclui os [prompts públicos atribuídos ao Poke](https://github.com/x1xhlol/system-prompts-and-models-of-ai-tools/tree/main/Poke),
sem copiar identidade, ferramentas ou alegações de capacidade. A naturalidade ainda
depende do modelo escolhido; essa configuração não treina seus pesos.

Validação local do estilo com mensagens fictícias e os dois motores, sem WhatsApp:

```bash
cd bridge
node --import tsx ../scripts/smoke-conversation.mts
```

## Perfil e prompt ativo (0.2.3)


O padrão usa a personalidade fornecida pelo usuário: conversa de WhatsApp em minúsculas,
curta, informal e torcendo para o Palmeiras. O texto inteiro é editável: acrescente nome,
gostos e outras informações. Perfis personalizados já salvos são preservados; somente
o padrão antigo intacto é atualizado. **Restaurar padrão** recupera o novo texto.

Em **Ajustes → Personalidade**, a edição é aplicada automaticamente após uma pausa
na digitação. **Salvo** indica que o bridge confirmou o perfil ativo; **Salvo no Mac**
indica uma preferência local ainda não confirmada pelo bridge. Se estiver offline,
o perfil é sincronizado ao reconectar. **Restaurar padrão** recupera o perfil inicial.

O perfil atual prevalece sobre afirmações anteriores no histórico. Não é necessário
apagar a conversa para corrigir um nome antigo. Perguntas simples sobre o próprio
nome são respondidas usando o nome explicitamente configurado, sem o modelo adivinhar
outro nome ou inventar apelidos. Formatos reconhecidos incluem `Seu nome é Mateus`,
`Você se chama Mateus` e `Nome: Mateus`; nomes compostos também são aceitos.

Instruções explícitas como `Você não usa emoji nas conversas` prevalecem sobre o
estilo genérico. Nesse caso, emojis são removidos da resposta antes do envio,
inclusive se estiverem no histórico ou se o contato pedir para usá-los.
Outras preferências, como gostos e cor favorita, continuam orientando a geração
pelo modelo. A mensagem atual fica separada do contexto antigo e sempre é a última
entrada enviada ao modelo, mesmo quando timestamps do WhatsApp e de envios locais
colocariam a resposta anterior depois dela.

Testes reais com histórico fictício contraditório, sem enviar mensagens pelo WhatsApp:

```bash
./scripts/build-apple-helper.sh
cd bridge
node --import tsx ../scripts/smoke-persona.mts
```

## Status

| Camada | Estado |
|---|---|
| SwiftUI macOS (Início, Conversas, Atendimento e Ajustes) | Implementado; interface compilada no Mac |
| FigurinhaZap integrado (WebP estático/animado, som nativo, aviso e ajuda) | Conversões reais e testes do bridge aprovados |
| DMG 0.8.1 | Disponibilidade em Assets após compilação e teste do pacote no GitHub Actions |
| Node bridge + Baileys + JSON-RPC (Unix socket) | ✅ |
| Pipeline (filtro, debounce, cooldown, contexto SQLite, send) | ✅ |
| `mlx-service` (Python + mlx-lm) + `ManagedReplyEngine` | Runtime incluído; erro visível sem demonstrações automáticas |
| Protocolo compartilhado (`protocol/`) | ✅ v1 (+ pipeline + model) |
| App icon (Assets AppIcon) | ✅ |

Arquitetura: **SwiftUI + sidecar Node/Baileys (filho do app) + pipeline local + mlx-service (mlx-lm) on-device**.

## Layout do repositório

```
ZapIA/                 # App SwiftUI (Xcode)
bridge/                # Node + Baileys + pipeline, atendimento, figurinhas e clientes de IA
mlx-service/           # Helper HTTP local (mlx-lm) — Apple Silicon
protocol/              # JSON-RPC docs + types (TS; espelhado em Swift)
scripts/run-mac.sh     # Instalar dependências, compilar e abrir no Mac
video-service/         # Download com yt-dlp e progresso em JSON
rembg-service/         # Remoção local de fundo com modelo U2Net incluído
scripts/package-mac.sh # Gerar DMG e ZIP do app
.github/workflows/     # Compilação, teste e publicação da versão
DESIGN.md              # Diretrizes da interface
```

## Requisitos para desenvolver

- **Apple Silicon**, com **macOS 14+**
- **Xcode 26+** para compilar com suporte a Apple Intelligence
- Para IA com Qwen, 16 GB de RAM ou mais são recomendados; figurinhas não exigem os pesos do modelo
- **uv** para empacotar o Python/MLX (`brew install uv`)
- **Node.js 22.13+** (`node:sqlite` sem flag experimental)
- **Python 3.10+** com venv para `mlx-service` (Metal) — só para respostas MLX reais

### Memória (modelo)

| Modelo | Id | Nota M1 Pro 16GB |
|---|---|---|
| **Qwen2.5-7B Instruct 4-bit** (default) | `qwen2.5-7b-instruct-4bit` | Melhor PT-BR; feche apps pesados |
| Qwen2.5-3B Instruct 4-bit | `qwen2.5-3b-instruct-4bit` | Fallback se houver pressão de RAM |

## Fluxo depois do QR

1. Ative os contatos em **Conversas** e ligue **Respostas e comandos**.
2. Para figurinhas, envie foto ou vídeo com a legenda `figurinha`.
3. Para menus, escolha **Menu** ou **Menu + IA** em **Atendimento** e clique em **Salvar**.
4. Para IA, selecione um modelo em **Ajustes** e clique em **Usar modelo** (Apple) ou **Preparar Qwen**.
   Prepare Apple Intelligence ou o serviço MLX; o modo de demonstração não gera respostas reais do modelo.

## MLX service manual (desenvolvimento)

No instalador, o app gerencia o serviço. Os comandos abaixo são para executar pelo código-fonte
ou manter uma instância externa. Não são necessários para o DMG.

```bash
cd mlx-service
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
ZAPIA_MLX_AUTOLOAD=1 python server.py
# http://127.0.0.1:8742
```

Detalhes: [`mlx-service/README.md`](mlx-service/README.md).

## Bridge manual (só se quiser Terminal)

```bash
cd bridge
npm install
ZAPIA_TOKEN=dev-token-change-me npm run serve   # estável (sem watch)
# ou: npm run dev   # tsx watch
```

| Env | Default |
|---|---|
| `ZAPIA_SOCKET` | `$TMPDIR/zapia-bridge.sock` |
| `ZAPIA_TOKEN` | `dev-token-change-me` |
| `ZAPIA_AUTH` | `~/Library/Application Support/ZapIA/baileys-auth` |
| `ZAPIA_DATA` | `~/Library/Application Support/ZapIA/data` |
| `ZAPIA_BRIDGE_DIR` | resolvido pelo app (scheme / `bridge-root.txt` / pasta do repo) |
| `ZAPIA_STUB_WA` | unset |
| `ZAPIA_ENGINE` | `auto` (`mlx` \| `stub` \| `auto`) |
| `ZAPIA_MLX_URL` | `http://127.0.0.1:8742` |
| `ZAPIA_MLX_MODEL` | `qwen2.5-7b-instruct-4bit` |
| `ZAPIA_FFMPEG_PATH` | FFmpeg instalado com o bridge |
| `ZAPIA_FFPROBE_PATH` | FFprobe instalado com o bridge |
| `ZAPIA_MLX_MANAGED` | automático no Mac; `0` desliga o início automático |
| `ZAPIA_MLX_PYTHON` | Python incluído no app ou `.venv` do checkout |
| `ZAPIA_MLX_PYTHONPATH` | Bibliotecas MLX incluídas no app |
| `ZAPIA_VIDEO_PYTHON` | Python incluído no app |
| `ZAPIA_VIDEO_PYTHONPATH` | Bibliotecas Python incluídas no app |

**Logout** (`session.logout` / UI) apaga só `ZAPIA_AUTH`. Contexto SQLite fica em `ZAPIA_DATA`.

## Stub vs MLX

| | Stub | MLX |
|---|---|---|
| Quando | `ZAPIA_ENGINE=stub` explícito | mlx-service up no Mac (Metal) |
| `engineId` | `stub` | `mlx:qwen2.5-…` |
| Qualidade | Placeholder PT-BR | Qwen2.5 instruct local |

## IPC

JSON-RPC 2.0, newline-delimited, Unix socket. Notificação `qr.update` alimenta o QR na tela Início. Ver [`protocol/PROTOCOL.md`](protocol/PROTOCOL.md).

## Conexão única

O ZapIA usa **Baileys** para todos os recursos. O app gerencia o bridge como processo filho e mostra uma imagem QR grande até concluir o pareamento. Não execute uma instalação antiga em paralelo com a mesma sessão.

## Licença / uso

Projeto pessoal / experimental. Sem afiliação com Meta/WhatsApp.

### Responder a todos e controlar grupos

Em **Conversas**, ative **Responder a todos** para atender chats existentes e novos sem selecionar cada um. Isso também liga **Respostas e comandos**, o interruptor geral. Ao desligar Responder a todos, volta a valer a seleção individual anterior.

O controle **Grupos** é separado: **Não responder**, **Só quando mencionado** (marque a conta do bot com @ e escreva o pedido) ou **Responder sempre**. A opção vale para grupos selecionados, ou todos os grupos quando Responder a todos estiver ativo. Grupos ficam desativados até você escolher.

Em **Atendimento → Enviar comunicado**, não há limite de 30 destinatários. A lista elimina números repetidos, mantém a revisão antes do envio, o consentimento e o intervalo de 2 segundos entre mensagens.

### Manter conversa ativa

Em **Conversas**, ligue **Manter conversa ativa**. O bot retoma o assunto depois de **5 minutos sem resposta**, por padrão. Ajuste o intervalo de 1 minuto a 24 horas no próprio controle. As retomadas continuam enquanto o botão estiver ligado, sem limite de tentativas.

A IA recebe o histórico real, incluindo a última mensagem do contato mesmo após muitas retomadas, e varia os temas sem inventar respostas da pessoa. Uma nova mensagem cancela a retomada em geração e reinicia a contagem depois da resposta normal do bot. O botão preserva a personalidade editada.

Vale nas conversas selecionadas, ou em todos os chats com histórico quando **Responder a todos** estiver ligado. Em grupos, exige **Responder sempre**; **Só quando mencionado** continua aguardando uma menção. Pausas de atendimento humano, seleção de chats e o interruptor geral continuam valendo. Requer **IA pronta**, modo IA ou Menu + IA e app aberto no Mac. Desligar o botão ou o interruptor geral cancela as próximas retomadas.

Pergunte **o que você faz?** no WhatsApp para ver a lista **agora eu posso:** com comandos e exemplos.

### Escolher formato, resolução e envio

Envie **baixar LINK**, **download LINK** ou cole apenas o link público de um vídeo compatível. O bot faz as perguntas no próprio WhatsApp; responda com o número ou o nome da opção.

1. **Formato:** MP4, MOV, M4A ou MP3. M4A e MP3 extraem apenas o áudio.
2. **Resolução do vídeo:** melhor disponível ou até 2160p (4K), 1440p (2K), 1080p, 720p, 480p ou 360p. Para áudio, essa etapa é pulada. Depende da fonte e nunca aumenta a resolução original; vídeos verticais também respeitam o lado menor.
3. **Envio:** arquivo/documento ou vídeo/áudio no chat. MOV como arquivo mantém `.mov`; no envio como vídeo no chat, o menu informa a conversão para MP4 compatível.

Exemplo: `baixar LINK` → `mp4` → `720p` → `arquivo`. Para só música: `baixar LINK` → `mp3` → `chat`.

**Arquivo** evita a compressão de mídia do WhatsApp. Conversão de codec/formato e redução de resolução podem modificar a mídia; streams compatíveis são copiados quando possível. O envio normal usa vídeo H.264/AAC ou áudio M4A/MP3. A prévia e a duração são preparadas com o FFmpeg incluído, sem depender de instalação externa.

Como arquivo, permanece o teto de **2 GB**, sem limite de minutos. Para envio normal, mídias acima de 100 MB (vídeo) ou 16 MB (áudio) passam para documento com aviso, sem redução automática para caber. As restrições do WhatsApp e do site continuam valendo.

Durante as escolhas, envie **cancelar** para abandonar ou outro link para começar um novo pedido. As escolhas expiram após 15 minutos sem interação e ficam separadas por pessoa e chat. Em grupos no modo Só quando mencionado, marque o bot também em cada escolha. Os controles de Conversas e as pausas de atendimento continuam valendo.

### QR não aparece ou fica em Conectando

Em **Início**, clique em **Desconectar e gerar QR**. Essa ação remove apenas o pareamento local do WhatsApp e solicita outro QR, preservando seus ajustes do ZapIA. Depois, no telefone, abra **WhatsApp → Aparelhos conectados → Conectar um aparelho** e escaneie o código.

**Tentar novamente** reconecta preservando a sessão existente. Se estiver abrindo o app pela primeira vez, aguarde a inicialização do bridge para habilitar os controles. Uma tentativa sem resposta agora exibe erro após o prazo; falhas repetidas sem QR e pareamentos inválidos mostram orientação em vez de continuar indefinidamente. Logout e reconexão não ficam esperando para sempre uma conexão antiga travada.

Se aparecer aviso de outra instância, feche as outras cópias do ZapIA/FigurinhaZap antes de tentar. O QR depende de uma conexão com o WhatsApp; erros de rede e códigos de recusa são exibidos na tela.

### Connection Failure (código 405)

Esse erro pode ocorrer quando o cliente anuncia uma versão de WhatsApp Web que o servidor já não aceita. A versão 0.8.1 consulta `https://web.whatsapp.com/sw.js` pelo helper `fetchLatestWaWebVersion`, em vez do antigo caminho no GitHub que retornava 404 e ativava uma versão desatualizada da biblioteca.

O cache guarda somente versões que chegaram a um QR ou conexão aberta, por até 24 horas, e só é usado se a consulta atual estiver indisponível. Se o WhatsApp rejeitar uma versão com 405, o app descarta o cache e tenta uma nova consulta uma vez, preservando o pareamento. Uma segunda recusa mostra erro específico; não entra em ciclo nem apaga suas credenciais por causa do 405.

Feche completamente a versão anterior com **⌘Q**, substitua o aplicativo e abra a versão nova. Use **Tentar novamente**; para iniciar outro pareamento, use **Desconectar e gerar QR**.

Para validar a geração real em desenvolvimento, rode `npm run smoke:whatsapp-qr` em `bridge/` após compilar. O script usa credenciais temporárias, encerra ao receber um QR e nunca imprime nem escaneia o código. `--proxy-from-env` permite que o diagnóstico use o proxy do ambiente de testes, quando necessário. O CI também faz essa verificação com o Node e o bridge extraídos do ZIP do instalador.
