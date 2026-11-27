# AETHER STRIKE — Diário de Desenvolvimento

Registro do trabalho de cada fase, das verificações feitas e dos bugs encontrados e corrigidos.
Método de verificação: `tsc --noEmit` sem erros + execução no navegador embutido com capturas de tela
(*snapshots* salvos por um endpoint de desenvolvimento do Vite) + testes automatizados por script que
avançam a simulação em passo fixo (`game.frame(1/60)`).

---

## Fase 0 — Planejamento
- Definidos visão, pilares, tecnologia (TypeScript + Three.js + Vite + Web Audio), competências e fases → `01-PLANEJAMENTO.md`.
- GDD com naves, armas, IA, dificuldade, HUD e controles → `02-GAME-DESIGN.md`.

## Fase 1 — Base do projeto
- `package.json`, `tsconfig.json` (strict), `vite.config.ts`, `index.html` com telas de carregamento/menu/controles/pausa/fim de jogo, CSS holográfico.
- Módulos centrais: matemática (PRNG determinístico, interceptação, distância segmento-ponto), configurações persistentes com perfis de qualidade, input unificado (teclado, mouse com joystick virtual, gamepad).
- **Verificação**: typecheck OK.

## Fase 2 — Mundo
- Gerador de terreno, workers, chunks com LOD e saias, árvores instanciadas, céu em cubemap, neblina de altura, água, nuvens.
- **Bugs encontrados e corrigidos:**
  1. **Tela totalmente branca** — a radiância do céu Preetham (~6) estava muito acima do terreno iluminado. *Correção*: escala `SKY_SCALE = 0.22` aplicada ao fundo, à neblina e ao reflexo da água; exposição recalibrada.
  2. **Jogador nascia sobre o oceano** — mapeado o terreno em ASCII pelo navegador para escolher a região. *Correção*: menos oceano (continentalidade +0.08), montanhas mais altas, deslocamento do ponto de origem para perto dos cânions.
  3. **Véu leitoso sobre toda a imagem** — isolado por testes A/B (bloom ligado/desligado): o bloom capturava o disco solar HDR e o céu. *Correção*: limiar de bloom alto (só emissivos), disco solar removido do cubemap e substituído por sprite controlado.
  4. **Iluminação chapada** — luz ambiente do ambiente (IBL) forte demais. *Correção*: `environmentIntensity` e luz hemisférica reduzidas.
  5. **Faixa clara no horizonte do oceano** — a cor da neblina era escurecida/dessaturada artificialmente. *Correção*: usar a cor exata do horizonte do cubemap.
  6. Grama pálida/amarelada → paleta e mistura por umidade ajustadas.

## Fase 3 — Nave, voo, cockpit, HUD
- Modelos procedurais das 4 naves, chamas de motor, cockpit, modelo de voo, câmeras (cockpit com atraso de cabeça por G, externa com mola, órbita de morte), HUD completo.
- **Bugs encontrados e corrigidos:**
  1. **Jogo travado em "carregando"** nos testes — o navegador pausa `requestAnimationFrame` em abas ocultas. *Correção*: `frame(fixedDt)` para avançar em passo fixo; `THREE.Clock` (obsoleto) substituído por `performance.now()`; `PCFSoftShadowMap` (removido no r187) → `PCFShadowMap`.
  2. **Linhas brancas saindo da nave até a origem** — rastros iniciavam com pontos em (0,0,0) e carimbo de tempo 0. *Correção*: carimbos inicializados como expirados.
  3. **Câmera do cockpit dentro da "espinha" dorsal** e cockpit ocupando a tela. *Correção*: espinha movida para trás da cabine, olho reposicionado, arco frontal removido (canopy em bolha), painel e trilhos rebaixados.
  4. Nuvens brilhantes demais (disparavam bloom) → iluminação das nuvens reduzida.

## Fase 4 — Combate e IA
- Projéteis, mísseis, flares, dano com escudo, IA de máquina de estados, 3 tipos de inimigos, dificuldade, ondas, pontuação.
- **Testes automatizados**: (a) alvo congelado à frente → acertos e abate; (b) IA × IA (jogador pilotado pela própria IA) por 60 s; (c) inimigos contra alvo em curva constante nas 3 dificuldades; (d) progressão de 4 ondas com mísseis inimigos e flares.
- **Bugs encontrados e corrigidos:**
  1. **Inimigos quase não acertavam** um alvo voando reto — ficavam a ~1,3 km. *Correção*: no ataque, aproximam até ~450 m e controlam o acelerador pela velocidade de aproximação; alcance máximo de tiro depende da habilidade; tempo de ataque antes do *extend* aumentado.
  2. **Erro de mira exagerado** (2,2° gerava ~20 m de dispersão a 550 m). *Correção*: recalibrado — Recruta 1,8°, Veterano 1,0°, Ás 0,35°.
  3. **Tiros invisíveis** — cápsulas de 0,28 m de raio. *Correção*: traçantes de 1,1 m × 26 m com cor HDR (bloom).
  4. **Morte com casco cheio** em passagens frente a frente (colisão nave-nave). *Correção*: colisões entre aeronaves desativadas (convenção do gênero arcade-sim).
  5. **Pitch zero com alvo exatamente atrás** no controlador da IA. *Correção*: magnitude do comando baseada no ângulo total.
  6. Inimigos difíceis de ver → escala visual 1,35×, sprites de brilho dos motores e rastro iônico vermelho.
  7. Rastro de fumaça do míssil fraco → partículas maiores, mais opacas, ruído menos agressivo.
  8. Míssil de 75 de dano deixava o Wraith com 5 de vida → 90.
- **Resultados de balanceamento** (alvo em curva constante, sem reagir): Recruta — dano esporádico; Veterano — desgasta o escudo continuamente; Ás — abate em ~30 s. Ondas: W1 só Wraiths; W2 + Talons; W4 + Warden.

## Fase 5 — Áudio, efeitos, menus
- Motor de áudio sintetizado completo, explosões com fogo/fumaça/destroços/luz/tremor, pós-processamento de combate, menus com persistência, tela cheia, vibração do gamepad.
- **Bugs encontrados e corrigidos:**
  1. Brilho dos motores estourado na câmera externa → intensidades HDR das chamas reduzidas.
  2. Rastro iônico do jogador poluía a visão → só inimigos têm rastro iônico.
  3. Aberração cromática forte demais em explosões próximas → reduzida.

## Fase 6 — Testes finais e polimento
- Build de produção (`vite build`) testado com `vite preview`: workers empacotados, sem erros, ganchos de depuração excluídos.
- **Bugs encontrados e corrigidos:**
  1. **Nascimento de frente para uma parede de montanha** no mapa Kepler. *Correção*: *spawn* inteligente — avalia 16 rumos, escolhe o corredor de 7 km com o terreno mais baixo e define a altitude acima do ponto mais alto dos primeiros 4 km.
  2. **Dois mapas com o mesmo horário** (mapeamento por `seed % 3`). *Correção*: tabela explícita por mapa.
  3. **Serrilhado nas cristas** em LODs distantes → crista do ruído arredondada e uma oitava a menos.
  4. **Ctrl+W fechava a aba** (Ctrl reduzia o acelerador, W era arfagem). *Correção*: W/S = acelerador, setas = arfagem; Ctrl não é mais usado.
  5. Menu podia exceder a altura de telas pequenas → painel com rolagem.

## Fase 7 — Ajustes pedidos após o primeiro teste do usuário
1. **Efeito de força G excessivo.** Causa raiz: as taxas de curva arcade geravam ~40 G calculados, então o túnel escuro aparecia em quase toda curva. *Correção*: "amortecedores inerciais" — o G sentido é 18% do bruto (curva máxima em cruzeiro ≈ 7,5 G); escurecimento só a partir de 6,5 G e limitado a 45% (antes 85% a partir de 7,5 G de um valor inflado); redout limitado a 30%; balanço da cabeça reduzido ~60%; dessaturação reduzida.
2. **Nariz muito pontudo.** Perfil da fuselagem do Seraph refeito: radome ogival arredondado, ~1,8 m mais curto.
3. **Painel de instrumentos** (`ui/CockpitPanel.ts`): painel físico no cockpit com 3 telas multifunção desenhadas ao vivo (15 Hz) — SYS·ARMAS (silhueta com dano, casco, escudo, boost, calor, munição, mísseis), TAC·RADAR (radar com rumo para cima, mísseis, bloco do alvo com distância, velocidade de aproximação, vida e estado da trava, onda) e NAV·ADI (horizonte artificial, velocidade, altitude, altímetro radar, razão de subida, rumo, G, acelerador) — além de uma faixa de luzes de alerta. Na vista de cockpit o radar e as barras saem do HUD (estão no painel); na câmera externa continuam no HUD. Arco de inclinação do HUD reduzido para não cobrir o painel.
4. **Avisos por voz**: sistema de *callouts* localizado (Português / Inglês / Desligado, escolhido no menu), com prioridade (PULL UP interrompe falas menos importantes) e limite de repetição por aviso: Arremeter/Pull up, Terreno, Altitude, Míssil disparado, Míssil próximo, Alvo travado, Alvo abatido, Escudo desativado, Casco crítico, Canhão superaquecido, Estol, Mísseis esgotados, avisos de onda. Alarme sintetizado "whoop-whoop" estilo GPWS toca junto com o PULL UP (funciona mesmo sem vozes instaladas no sistema).
- **Verificação**: G em curva máxima medido em 7,5; mergulho contra o solo disparou "Terreno" → "Arremeter" + 2 alarmes; vozes pt-BR e en-US detectadas no navegador; capturas do painel com alvo travado e horizonte inclinado.

## Fase 8 — "Não morro e não consigo abater": reavaliação do combate
Relato do usuário: mesmo deixando-se atingir não era abatido, e não conseguia abater inimigos; vozes muito baixas.

**Diagnóstico** com um harness automatizado (`tools/qa-harness.js`) que pilota o jogador pelo **caminho real de input** (manche, canhão, trava, mísseis) e mede abates/acertos/mortes em 60–90 s de combate:
- Os mecanismos de abate funcionavam (abates registrados nos dois sentidos), o problema era **balanceamento**.
- Jogador passivo no Veterano: 42 acertos inimigos em 90 s e apenas 25 de dano no casco — o escudo regenerava mais rápido do que o dano chegava. **Impossível morrer.**
- Jogador atacando com perseguição quase perfeita: 2 abates em 90 s, 5,6% de acerto. Inimigos tinham **boost infinito** (520 m/s contra 380 m/s do jogador) e entravam em evasão a cada decisão (0,45 s) sempre que o jogador ficava na cauda.

**Correções:**
- Boost da IA com energia limitada (como o do jogador); velocidades de boost dos inimigos 450–500 m/s (jogador 560).
- Evasão contra tiro: uma reação por episódio de ameaça, com recarga de 5–9 s, duração menor e sem boost → janelas reais de tiro.
- Dano do canhão do jogador 6 → 9; caixa de acerto dos inimigos +30%; assistência de mira de 3° → 4,5°; regeneração de escudo inimigo 6 → 3/s.
- Dano dos canhões inimigos 3,2–4,5 → 5,5–7 (× multiplicador da dificuldade); mísseis inimigos 32–40 → 40–48; regeneração do escudo do jogador 10 → 6/s após 5 s sem dano.
- Som de acerto confirmado mais alto.

**Resultados após a correção:**

| Cenário | Antes | Depois |
|---|---|---|
| Veterano, jogador passivo | sobrevive 90 s indefinidamente | **abatido em ~35 s** |
| Ás, jogador passivo | abatido em ~30 s | abatido em ~35 s |
| Recruta, jogador passivo | sem dano | recebe dano, sobrevive (tolerante) |
| Veterano, jogador atacando | 2 abates / 90 s | **9 abates / 90 s** (2ª rodada: 2 em 60 s) |
| Recruta, jogador atacando | — | 5 abates / 60 s (2 ondas) |
| Ás, jogador atacando | — | 4 abates / 90 s, termina com 28% de casco |

**Volume das vozes**: a síntese de fala do navegador já estava no máximo possível (volume 1,0, não amplificável). Solução: **ducking** — enquanto uma voz fala, os sons do jogo (motor, tiros, música) caem para 28% e voltam suavemente depois; a voz não depende mais do volume geral; alarme GPWS ~2,4× mais alto.
