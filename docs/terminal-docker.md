## Hospedagem opcional em VPS Linux (Docker Compose)

Execute a partir da raiz do repositório. A VPS precisa ficar ligada, com Docker instalado e configurado para iniciar no boot. Nenhuma porta do bot é publicada; a conexão com os serviços externos é de saída.

1. Autorize apenas os chats de teste em `ZAPIA_ALLOWED_CHATS` no `.env`. Para habilitar IA, configure `OPENROUTER_API_KEY` (DeepSeek padrão; `OPENROUTER_MODEL` é opcional) no ambiente ou em `.env` (crie com permissão 600 e nunca faça commit). Deixe a chave vazia para não usar IA.
2. Rode `docker compose build`.
3. Para parear, rode `docker compose run --rm zapia` no terminal privado e leia o QR com o WhatsApp de teste. Não compartilhe prints, logs com o QR, nem arquivos de sessão. Quando terminar o pareamento, pare com **Ctrl+C** (não desvincule o aparelho) e rode `docker compose up -d`.
4. Verifique o estado com `docker compose ps`. O Compose reinicia o bot se o processo sair, exceto quando você o parar explicitamente.

A sessão fica no volume `zapia-data`, em `/data` dentro do contêiner. Para preservar a sessão, **não** use `docker compose down -v`; para fazer backup, pare o bot e proteja o backup como credencial. O volume pertence ao host; trocar ou apagar a VPS sem migrá-lo perde a sessão. Desligue qualquer outra instância que use a mesma pasta de sessão. Baileys não é um cliente oficial do WhatsApp: use um número de teste antes de depender do bot.
