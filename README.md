# Repertório de Xadrez — V3

Treinador gratuito de repertório de xadrez, com repetição espaçada FSRS-7. O IndexedDB mantém os dados locais e a integração opcional com Supabase prepara a sincronização entre dispositivos.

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

A publicação é feita pelo GitHub Actions / GitHub Pages a partir da branch `feat/v3-fsrs-trainer` durante o desenvolvimento e da `main` após o lançamento. Depois que a primeira execução do workflow terminar com sucesso e o GitHub Pages estiver configurado para usar GitHub Actions, o endereço será:

https://odestruidordemundos.github.io/Repertorio-xadrez/

Os dados são armazenados localmente no navegador utilizado. Para não perder seu repertório, exporte backups JSON regularmente. Limpar os dados do site ou usar outro navegador/dispositivo não transfere os dados automaticamente.

### Executar localmente

Requer Node.js 24 ou superior.

```bash
npm ci
npm run dev
```

Abra o endereço local informado pelo Vite no terminal (normalmente `http://localhost:5173`).

### Testes automatizados

```bash
npm ci
npm test
npm run build
```

## Arquitetura

- **Interface:** Vite + JavaScript nativo.
- **Regras de xadrez:** `chess.js`.
- **Agendamento:** `ts-fsrs v6`, implementação do FSRS-7.
- **Persistência principal:** IndexedDB.
- **Sincronização opcional:** Supabase Auth + tabelas protegidas por RLS.
- **Backup:** JSON.

## Limitações e validação pendente

- O arrastar de peças está implementado para mouse/desktop; em telas touch, use selecionar a peça e tocar na casa de destino.
- A promoção ainda usa uma caixa de diálogo simples do navegador.
- Ainda precisamos validar visualmente o tabuleiro em navegadores e dispositivos reais e ampliar os testes com PGNs exportados por diferentes programas.
- Biblioteca pessoal de finais: criação e edição de cards com FEN, pergunta, tema, dificuldade, solução PGN validada e comentários.
- Estudo de finais no tabuleiro 3D, navegação lance a lance, perspectiva girável e opção de posição espelhada.
- Revisões dos finais agendadas pelo mesmo FSRS-7, com histórico salvo no IndexedDB e incluído nos backups/sincronização existentes.

- Stockfish/análise de engine e Chess960 não estão implementados.
- A equivalência de transposição é conservadora: considera peças, lado a jogar, direitos de roque e en passant; não modela semântica de repetição ou regra dos 50 lances.

## Privacidade

Sem entrar em uma conta, os dados permanecem somente no IndexedDB do navegador. Ao entrar, a integração Supabase sincroniza repertórios, posições e histórico entre dispositivos. O acesso às tabelas é protegido por RLS e cada conta acessa apenas seus próprios registros. Exporte backups JSON regularmente. Exclusões de repertórios, posições e revisões são propagadas entre dispositivos por marcadores de exclusão sincronizados (`deleted_at`). Restaurar um backup substitui os dados locais, mas não deve ser entendido como uma instrução para apagar registros remotos ausentes no arquivo.

## Licença

A definir pelo mantenedor do repositório.


## Configuração da sincronização

1. No GitHub, abra **Settings → Secrets and variables → Actions → Variables**.
2. Crie a variável `VITE_SUPABASE_URL` com a URL do projeto Supabase.
3. Crie a variável `VITE_SUPABASE_PUBLISHABLE_KEY` com a Publishable Key do projeto.
4. No Supabase, em **Authentication → URL Configuration**, inclua o endereço publicado do GitHub Pages em **Redirect URLs**.
5. Aguarde a publicação da branch de teste. O botão de login envia um link mágico para o e-mail informado.

A chave Publishable pode ser usada no navegador porque as tabelas exigem sessão autenticada e aplicam RLS. Nunca coloque uma chave `service_role` no frontend.
