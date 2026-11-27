# AETHER STRIKE — Arquitetura Técnica

## Visão geral

```
main.ts ──► Game (core/Game.ts) ──┬─ World ──┬─ Atmosphere (céu, luzes, neblina, sombras, sol)
   │                              │          ├─ Terrain ── pool de Web Workers (terrain.worker.ts → TerrainGen)
   └─► Menu (DOM)                 │          ├─ Water
                                  │          └─ Clouds
                                  ├─ Player / Enemy[] (Ship → FlightModel + ShipModel + Trails)
                                  │            └─ EnemyAI (máquina de estados)
                                  ├─ Combat (projéteis, mísseis, flares, dano)
                                  ├─ Effects (partículas, explosões, luzes de flash)
                                  ├─ AudioEngine (Web Audio, síntese procedural)
                                  ├─ PostFX (EffectComposer: Render → Bloom → Combat FX → Output)
                                  ├─ HUD (canvas 2D)
                                  └─ Input (teclado, mouse com pointer lock, gamepad)
```

### Loop de frame (`Game.frame`)

1. `Input.update` → estado de controle do frame (com detecção de borda para ações).
2. Estado do jogo: `loading` → `menu` (modo atração com piloto automático) → `playing` ↔ `paused` → `dead`.
3. Jogador: acelerador/boost/freio → `FlightModel.update` → alvo/trava/lead → armas.
4. Inimigos: `EnemyAI.update` (decisão em intervalos de reação, pilotagem a cada frame).
5. Colisão com o terreno (altura analítica, não é raycast em malha).
6. `Combat.update` (projéteis por segmento × esfera, mísseis guiados, flares) → eventos (acerto/abate/lançamento).
7. Efeitos, fumaça de dano, remoção de mortos, lógica de ondas.
8. Sincronização visual (malhas, rastros), câmera, mundo (streaming de terreno, origem flutuante), áudio.
9. Pós-processamento + HUD.

O `frame(fixedDt?)` aceita um passo fixo — usado pelos testes automatizados (o navegador pausa o `requestAnimationFrame` quando a aba está oculta).

## Mundo

### TerrainGen (`world/TerrainGen.ts`)
Função de altura determinística `height(x, z)` usada tanto pelos workers (malha) quanto pela thread principal (colisão, IA, altímetro radar, linha de visada):
- **Continentalidade** (2 oitavas de ruído de baixíssima frequência) → oceano / planície / terras altas.
- **Domain warping** (deslocamento das coordenadas por outro ruído) para cordilheiras orgânicas.
- **Ruído multifractal "ridged"** (5 oitavas, com peso por oitava e crista arredondada para evitar serrilhado no LOD) → montanhas com vales largos.
- **Colinas** FBM nas terras baixas; vales glaciais achatados.
- **Região de mesetas/cânions**: rede de cânions sinuosos da faixa em torno do zero de um ruído deformado, com **paredes em terraços** (quantização suave) e topo erodido.
- Bioma: umidade, floresta, cânion → cor por vértice (areia, grama seca/úmida, floresta, rocha clara/escura, arenito estratificado vermelho/ocre, neve acima da linha de neve que depende de inclinação e umidade).

### Terrain (`world/Terrain.ts`)
- Chunks de **2048 m**, raio de visão configurável (5–10 chunks, até ~20 km).
- **5 níveis de LOD** por distância (128/64/32/16/8 segmentos em qualidade Alta), **saias** (skirts) nas bordas para esconder fendas entre LODs.
- Geração em **pool de 2–4 Web Workers**, buffers transferíveis (zero cópia), fila priorizada por distância, descarte de requisições obsoletas.
- **Árvores**: pinheiros low-poly instanciados (`InstancedMesh`) nos chunks LOD 0–1, posicionados pelo worker por densidade de floresta, inclinação e altitude.
- Material `MeshStandardMaterial` com `onBeforeCompile`: textura de detalhe procedural (ruído 4D tileável) em 3 escalas para quebrar repetição, amostragem vertical nas encostas (estratos), *bump* procedural que esmaece com a distância.
- `raycast()` por marcha na função de altura (linha de visada, PULL UP, oclusão do sol).

### Origem flutuante
Quando o jogador se afasta mais de 1,5 chunk da origem da cena, todo o conteúdo é deslocado por um múltiplo de 2048 m (`World.onRebase`): chunks, naves, rastros, projéteis, mísseis, partículas, nuvens, luzes, câmera. O deslocamento acumulado é passado aos shaders (`uOrigin`) para que texturas mundiais não "pulem". Resultado: precisão de float32 em distâncias ilimitadas.

### Atmosphere (`world/Atmosphere.ts`)
- Céu `Sky` (Preetham) renderizado **uma vez** num `WebGLCubeRenderTarget` HDR → fundo da cena + `PMREM` para iluminação baseada em imagem (reflexos metálicos das naves).
- A radiância do céu é escalonada (`SKY_SCALE`) para o mesmo intervalo do terreno iluminado pelo sol (evita céu estourado com o bloom).
- **Neblina de altura exponencial** analítica (integral fechada ao longo do raio) com **dispersão solar** (a neblina fica dourada na direção do sol), instalada substituindo os *chunks* de shader de neblina do Three.js → vale para todos os materiais. Cor da neblina amostrada do horizonte do cubemap.
- Luz direcional com sombra de 2048² seguindo o jogador (com *snapping* de texel), luz hemisférica, sprite HDR do sol (sem disco no cubemap para controlar o bloom).

### Water / Clouds
- Oceano: plano que segue a câmera; normais de 4 camadas de ruído animado, fresnel de Schlick, reflexo do cubemap do céu, brilho especular do sol em 2 lóbulos.
- Nuvens: ~800 billboards instanciados agrupados em aglomerados, iluminação topo/base + *silver lining* contraluz, desvanecimento ao se aproximar (voar através delas), ordenação de trás para frente a cada 6 frames, reciclagem toroidal ao redor do jogador.

## Entidades

### FlightModel (`entities/FlightModel.ts`)
- Velocidades angulares locais (arfagem/guinada/rolagem) amortecidas criticamente em direção ao comando → sensação de inércia.
- Autoridade de comando reduzida em baixa velocidade.
- Energia: `v += -forward.y · g · 1.1 · dt` (subida perde, mergulho ganha); arrasto induzido proporcional à taxa de curva; aceleração/arrasto rumo à velocidade alvo do acelerador; boost; freio aerodinâmico.
- Vetor velocidade converge para o nariz com taxa de "aderência" (derrapagem visível no marcador de trajetória).
- Afundamento em baixa velocidade (perda de sustentação) e estimativa de G com "amortecedores inerciais" (18% do G bruto).

### ShipModel (`entities/ShipModel.ts`)
Geometria 100% procedural (`LatheGeometry` para fuselagens/naceles, `ExtrudeGeometry` para asas/canards/derivas), textura de painéis gerada em canvas, materiais PBR metálicos, faixas emissivas, chamas de motor aditivas que escalam com o acelerador e boost, sprite de brilho, luzes de navegação. 4 estilos: Seraph (jogador), Wraith, Talon, Warden. Cockpit separado (painel, MFDs, combinador, trilhos) preso à nave.

### Ship / Player / Enemy
`Ship` = modelo de voo + malha + casco/escudo (regeneração após 4 s sem dano) + estado de armas (cooldown, calor, munição) + rastros. `Player` adiciona boost com energia, seleção/trava de alvo, mira com *lead* e assistência. `Enemy` adiciona a IA e escala visual de 1,35× para legibilidade.

## IA (`ai/EnemyAI.ts`)
- **Percepção**: a posição/velocidade do jogador é "fotografada" a cada `reaction` segundos e extrapolada — inimigos fáceis reagem tarde.
- **Estados**: `patrol`, `engage` (perseguição pura/antecipada), `attack` (aproxima até ~450 m, controla o acelerador pela velocidade de aproximação, dispara rajadas dentro do cone com erro de mira por dificuldade, trava e lança mísseis), `evade` (quebra perpendicular à ameaça com *jinks*, boost, flares), `extend` (afasta-se para reposicionar).
- **Gatilhos de ameaça**: míssil vindo (uma reação por míssil, com probabilidade = habilidade) e jogador na cauda apontando para ele.
- **Sempre ativos**: desvio de terreno (sondas a 0,8/1,8/3,2 s à frente + altura atual), limite de mergulho perto do solo, teto, separação entre aliados.
- **Pilotagem bank-to-turn**: transforma a direção desejada para o espaço local; rola para colocar o alvo no plano de arfagem e puxa; ajuste fino com arfagem/guinada quando quase alinhado; empurra (G negativo) para pequenas correções para baixo.
- **Linha de visada** pelo terreno (não atira através de montanhas).

## Combate (`combat/Combat.ts`)
- Projéteis de plasma: até 900, renderizados com **um único `InstancedMesh`** (cor por instância HDR → bloom). Colisão por **segmento × esfera** (sem "tunelamento" a 1500 m/s). Impacto no terreno gera faíscas e poeira.
- Mísseis: aceleração até a velocidade máxima, **perseguição com antecipação** limitada por taxa de curva, limite de *gimbal* do buscador (perde o alvo se ficar atrás), espoleta de proximidade, dano direto + área, autodestruição ao fim do combustível, rastro de fumaça.
- Flares: 6 iscas por disparo; cada míssil que persegue a nave pode ser seduzido (85% contra mísseis inimigos lançados no jogador; habilidade da dificuldade para os inimigos); muito perto (<120 m) o buscador não é enganado.

## Efeitos (`fx/`)
- `ParticleSystem`: simulação em CPU em `Float32Array` (sem alocações), renderização em **uma** chamada de desenho por sistema (pontos com shader próprio, tamanho com perspectiva, fumaça com ruído). Partículas "emissoras" (destroços em chamas que deixam rastro de fumaça).
- `Effects`: explosões (clarão, bolas de fogo, fumaça, faíscas, destroços em chamas, luz pontual, tremor de câmera), impactos, escudo, boca do canhão, rastro de míssil, flares, fumaça de dano.
- `Trail`: fitas voltadas para a câmera (vapor nas pontas de asa em G alto; rastro iônico dos inimigos para legibilidade).
- `PostFX`: MSAA 4× em render target HDR (half float) → Unreal Bloom (limiar alto, só emissivos) → shader de combate (vinheta, blackout/redout por G, clarão de dano, aberração cromática, desfoque radial no boost, granulação) → OutputPass (ACES + sRGB).

## Áudio (`audio/AudioEngine.ts`)
Grafo Web Audio: fontes → `sfx` → `master` → compressor → saída, com envio para reverberação por convolução (impulso gerado). Sons contínuos (motor, turbina, ruído grave, vento, boost, tons de trava, alerta de míssil, trilha ambiente) modulados por parâmetros a cada frame; sons pontuais sintetizados sob demanda (osciladores + ruído filtrado + envelopes). `PannerNode` HRTF para fontes 3D, atraso de propagação do som em explosões distantes, Doppler simulado nos motores inimigos. Voz via Web Speech API com limite de repetição.

## Painel de instrumentos (`ui/CockpitPanel.ts`)
Malhas do painel presas ao cockpit; cada MFD é um `CanvasTexture` redesenhado a 15 Hz a partir do mesmo `HudData` do HUD (sem custo de render extra além de 4 uploads de textura pequenos). Material sem tone mapping para manter as cores das telas.

## Voz (`AudioEngine.callout`)
Tabela de frases por id (PT/EN), escolha automática de uma voz do sistema no idioma, prioridade (avisos de terreno e míssil cancelam falas informativas), limite de repetição por id; `gpwsWhoop()` sintetiza o alarme de terreno. Os gatilhos ficam em `Game.voiceCallouts` (tempo até impacto por raycast, altitude radar, mísseis, trava, escudo, calor, estol, munição).

## HUD (`ui/HUD.ts`)
Canvas 2D sobreposto, consciente de DPR, desenhado a cada frame a partir de um `HudData`. Projeção mundo→tela com tratamento de pontos atrás da câmera (setas na borda). *Lens flare* em espaço de tela com visibilidade testada por raycast no terreno.

## Configurações (`core/Settings.ts`)
Persistidas em `localStorage`. Perfis de qualidade (Baixo/Médio/Alto/Ultra) controlam pixel ratio, raio de visão, bloom, sombras, densidade de árvores, nuvens, limite de partículas e resolução de LOD. Qualidade e mapa exigem recriar o mundo → a página recarrega e a missão inicia automaticamente.
