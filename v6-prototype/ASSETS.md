# Créditos e recursos 3D — V6

## Peças Staunton

Todas as peças do protótipo são construídas proceduralmente no próprio código de `v6-prototype/index.html`, usando geometrias do Three.js. Isso inclui cavalos, torres, bispos, dama, rei e peões.

Não há modelos 3D externos de peças nem dependência de licença de terceiros para esses elementos. A geometria procedural permite manter escala, encaixe nas casas, materiais e iluminação coerentes entre todas as peças.

## Demais recursos

- Three.js e OrbitControls são carregados pela CDN jsDelivr, conforme o import map de `v6-prototype/index.html`.
- Texturas de madeira e materiais das peças são gerados proceduralmente no navegador.
- O tabuleiro, a iluminação, as sombras e a câmera também são criados em tempo de execução.

A V6 continua isolada na branch de protótipo e não altera os dados nem a experiência estável da V5.

## Treino 3D (V6.2)

O modo de treino lê, em transação IndexedDB somente leitura, os repertórios e posições já salvos pela demonstração principal (`repertorio-xadrez-v3`). Não cria stores, não grava posições e não altera FSRS, revisões, sincronização ou backups. A lógica de seleção e validação de lances fica em `training.js`, com testes automatizados em `tests/v6-training.test.js`.
## Partida presencial local (V6.3)

O modo de partida presencial usa a dependência `chess.js` já presente no projeto para validar movimentos legais, turnos, xeque, xeque-mate, empates e promoção. As partidas acontecem localmente no mesmo dispositivo; não há adversário online nem envio de lances para serviços externos. O histórico é mantido apenas na memória da página e não é gravado no IndexedDB, FSRS, sincronização ou backups. Os testes da lógica de estado e histórico ficam em `tests/v6-local-game.test.js`.


## Treino diário com tabuleiro 2D/3D

A tela real de revisão diária agora oferece um seletor 2D/3D. O modo 2D permanece como padrão; a preferência visual é armazenada separadamente em `localStorage`, sem escrever em IndexedDB nem alterar cards, agendamentos FSRS, revisões, sincronização ou backups. O tabuleiro 3D é carregado dinamicamente somente quando selecionado, e envia os lances ao mesmo fluxo de validação do card existente. O módulo `src/three-board.js` usa Three.js e OrbitControls via esm.sh, com peças Staunton procedurais. A preferência e seus fallbacks são cobertos por `tests/board-mode.test.js`.
