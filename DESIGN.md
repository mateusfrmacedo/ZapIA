# ZapIA — interface

App nativo macOS para conectar o WhatsApp, escolher conversas e usar IA, menus e figurinhas.

## Referências

- [FigurinhaZap](https://github.com/mateusfrmacedo/figurinhaZap): QR central, status curto e uma ação principal.
- [Awesome DESIGN.md](https://github.com/VoltAgent/awesome-design-md): formato para documentar decisões visuais.
- [Análise de Threads](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/threads/DESIGN.md): inspiração conceitual para tipografia de sistema, divisórias leves e conteúdo com pouca decoração. Este documento é original do ZapIA; não reproduz a análise nem sua marca.

## Cores e superfícies

Usar superfícies e texto semânticos de SwiftUI, acompanhando os modos claro e escuro do Mac.
A única cor de ação é o verde do FigurinhaZap: #196B4B no claro, #65C594 no escuro.
Usar vermelho para falhas e estados destrutivos. Não depender só da cor: incluir texto ou símbolo.
Sem gradientes, sombras grandes ou blocos decorativos.

## Tipografia e espaço

Fonte do sistema. Títulos de página em largeTitle semibold; nomes em headline;
descrições em callout; estado e metadados em caption. Monoespaçada apenas nos comandos.
Espaçamento: 4, 8, 12, 16, 24 e 32 pontos. Coluna inicial até 440 pontos;
comandos até 640. Sidebar entre 170 e 230. Campos nativos e foco de teclado visível.

## Navegação e ações

Cinco destinos: Início, Conversas, Atendimento, Comandos, Ajustes.
Início: QR, estado e Conectar; quando conectado, ativação e Escolher conversas.
Conversas: busca, contador, controle global e uma chave por contato. Número no tooltip,
sem identificadores técnicos em cada linha. Se os grupos forem exibidos, sinalizar o bloqueio.
Atendimento: seletor IA/Menu/Menu + IA e Salvar. Mostrar campos de menu somente nos modos
que os usam. Saudação, horário, equipe e comunicados ficam recolhidos até serem necessários.
Comandos: linhas com divisórias, comando e uma frase. Não empilhar cartões para cada item.
Ajustes: modelo, personalidade e Avançado. Diagnóstico, logs e caminhos somente no diagnóstico.

## Texto e estados

Frases curtas em português. Preferir Conversas, Salvar, Conectar, Ativar e Recarregar.
Não exibir IPC, bridge, engineId, debounce ou cooldown no fluxo principal.
Manter erros acionáveis, progresso durante tarefas, rótulos acessíveis e confirmação de envio
de comunicados. As alterações de atendimento exigem Salvar; a personalidade salva automaticamente.
Não afirmar que uma resposta foi enviada antes da confirmação do envio.
