# Repertório de Xadrez — V3

Treinador local e gratuito de repertório de xadrez, com repetição espaçada FSRS-7. Não exige conta nem servidor: repertórios, revisões e histórico ficam no IndexedDB do navegador.

## O que já está implementado

- Importação de PGNs com múltiplas partidas, variantes RAV recursivas, comentários e NAGs.
- Validação de lances legais com `chess.js`.
- Reconhecimento conservador de transposições por FEN e união de respostas alternativas.
- Repertórios separados, com seleção de estudo por Brancas, Pretas ou Ambas.
- Agendamento FSRS-7, avaliações Again / Hard / Good / Easy e histórico de revisões.
- Tabuleiro interativo: selecionar peças por clique/toque, visualizar destinos legais, mover por clique/toque ou arrastar no computador e girar o tabuleiro.
- Reprodução automática da primeira resposta adversária cadastrada após um lance correto.
- Exportação e restauração de backup JSON.

## Abrir e testar

### Versão de demonstração no navegador

A publicação de teste é feita pelo GitHub Actions / GitHub Pages a partir da branch `feat/v3-fsrs-trainer`. Depois que a primeira execução do workflow terminar com sucesso e o GitHub Pages estiver configurado para usar GitHub Actions, o endereço será:

https://odestruidordemundos.github.io/Repertorio-xadrez/

Os dados são armazenados localmente no navegador utilizado. Para não perder seu repertório, exporte backups JSON regularmente. Limpar os dados do site ou usar outro navegador/dispositivo não transfere os dados automaticamente.

### Executar localmente

Requer Node.js 24 ou superior.

```bash
npm install
npm run dev
```

Abra o endereço local informado pelo Vite no terminal (normalmente `http://localhost:5173`).

### Testes automatizados

```bash
npm test
npm run build
```

## Arquitetura

- **Interface:** Vite + JavaScript nativo.
- **Regras de xadrez:** `chess.js`.
- **Agendamento:** `ts-fsrs v6`, implementação do FSRS-7.
- **Persistência:** IndexedDB.
- **Backup:** JSON.

## Limitações e validação pendente

- O arrastar de peças está implementado para mouse/desktop; em telas touch, use selecionar a peça e tocar na casa de destino.
- A promoção ainda usa uma caixa de diálogo simples do navegador.
- Ainda precisamos validar visualmente o tabuleiro em navegadores e dispositivos reais e ampliar os testes com PGNs exportados por diferentes programas.
- Stockfish/análise de engine e Chess960 não estão implementados.
- A equivalência de transposição é conservadora: considera peças, lado a jogar, direitos de roque e en passant; não modela semântica de repetição ou regra dos 50 lances.

## Privacidade

O aplicativo não envia seu repertório para um servidor. Os dados permanecem no armazenamento local do navegador. Exporte backups JSON antes de limpar os dados do site ou trocar de dispositivo.

## Licença

A definir pelo mantenedor do repositório.
