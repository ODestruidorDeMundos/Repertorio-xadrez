# Catálogo de aberturas

O arquivo `chess-openings.tsv` contém o catálogo de nomes e linhas PGN do projeto [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings).

- Fonte: Lichess Chess Openings
- Licença: CC0 1.0 (domínio público)
- Dados: código ECO, nome da abertura e sequência PGN de referência.

O script `scripts/generate-opening-index.js` converte o catálogo em um índice de posições durante os ciclos de teste, desenvolvimento e build. O índice gerado não precisa ser versionado; o catálogo TSV é a fonte mantida no repositório.
