# Repertório de Xadrez — V3

Treinador local de repertório com repetição espaçada baseada na biblioteca **FSRS**. O projeto é gratuito e não exige conta nem backend.

## Desenvolvimento

Requer Node.js 24 ou superior (exigência do ts-fsrs v6).

```bash
npm install
npm run dev
npm test
npm run build
```

## Arquitetura

- **Interface:** Vite + JavaScript nativo.
- **Regras de xadrez:** `chess.js`, usado para validar SAN e reproduzir lances legais.
- **Agendamento:** `ts-fsrs`, implementação oficial em TypeScript do FSRS-7 via ts-fsrs v6.
- **Persistência:** IndexedDB no navegador.
- **Backup:** exportação e restauração em JSON.

## Escopo da fundação V3

- Importação multi-partida de PGN com validação de legalidade e variantes RAV recursivas.\n- Preservação de comentários e NAGs nos cartões.\n- Reconhecimento de transposições por FEN normalizado e união de respostas alternativas em um único cartão.\n- Reimportação sem reiniciar o histórico FSRS de cartões já existentes.
- Criação de cartões por posição anterior ao lance esperado.
- Avaliações Again / Hard / Good / Easy encaminhadas ao FSRS.
- Banco local e backup JSON.
- Estatísticas iniciais do repertório.

## Limitações conhecidas — trabalho em andamento

Esta primeira etapa importa a **linha principal** do PGN. Preservação integral de árvores RAV/variantes, comentários e NAGs, deduplicação de transposições com política de repertório, interface de tabuleiro interativa, análise Stockfish e suíte ampliada de regressão ainda são etapas planejadas. Não trate esta fundação como versão final para importar um repertório complexo sem conferir os dados.

A resposta é comparada por UCI com todas as continuações importadas para aquela posição. A importação de cada partida é atômica: se uma variante contém lance ilegal, nenhuma posição daquela partida é adicionada. Ainda é necessário ampliar os testes com PGNs reais de diferentes exportadores e revisar casos especiais de FEN/Chess960.

## Privacidade

Os dados de treino permanecem no armazenamento local do navegador. Limpar os dados do site pode apagá-los; mantenha backups JSON fora do navegador.

## Licença

A definir pelo mantenedor do repositório.
