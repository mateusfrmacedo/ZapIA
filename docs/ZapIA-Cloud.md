# ZapIA Cloud — plano futuro (18/12/2026)

Status: planejamento, não implementado nem testado. Objetivo: executar o bot 24h sem depender do MacBook, com custo mensal pretendido de R$ 0.

## Infraestrutura
- Oracle Cloud Always Free, preferencialmente região São Paulo, Ubuntu ARM64, VM Ampere A1 Flex inicialmente 1 OCPU, 4 GB RAM e 50 GB de disco, sujeito à franquia e capacidade vigentes.
- Node.js, Python se necessário, FFmpeg, Sharp, yt-dlp e Docker Compose; validar compatibilidade ARM64 e substituir dependências exclusivas do macOS.
- Docker com restart: unless-stopped, volumes persistentes para sessão do WhatsApp e configurações, backups protegidos e monitoramento.
- Painel web autenticado opcional para QR Code, status, modelo e reinício; HTTPS e acesso restrito.

## Funções
- Figurinhas estáticas e animadas, remoção de fundo e download de vídeos autorizados, processados no servidor sem API de IA.
- WhatsApp com reconexão e sessão persistente; integração não oficial pode sofrer bloqueios.
- IA DeepSeek via OpenRouter, substituindo Qwen na versão cloud. Base URL: https://openrouter.ai/api/v1. Chave em OPENROUTER_API_KEY (segredo local, nunca no GitHub). OPENROUTER_MODEL configurável: selecionar um DeepSeek gratuito disponível no catálogo; alternativa openrouter/free ou outro modelo gratuito aprovado. Validar preços e impedir fallback pago; tratar limites e indisponibilidade sem cobrança. Não publicar sessão, QR ou credenciais.
- Alternativa experimental: DeepSeek destilado via Ollama local, sujeito à RAM e desempenho CPU.

## Custos e riscos
Meta R$ 0/mês, não garantia. Confirmar franquias Oracle e OpenRouter antes da implantação. Oracle pode recuperar instâncias gratuitas ociosas e apresentar Out of host capacity. Dimensionar para uso real, sem carga artificial; manter backups e plano de migração. Não migrar para Pay As You Go nem contratar recursos pagos sem autorização; alertas de orçamento não são bloqueios de cobrança.

## Próximos passos
1. Verificar disponibilidade e condições atuais da Oracle e dos modelos gratuitos.
2. Inspecionar código existente e criar versão Linux/Docker sem alterar comportamento do aplicativo macOS.
3. Testar figurinhas, downloads, IA, reconexão, persistência e reinício.
4. Implantar somente após validação de custos e segurança.
