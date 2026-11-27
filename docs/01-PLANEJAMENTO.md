# AETHER STRIKE — Planejamento do Jogo

## 1. Visão

**Aether Strike** é um simulador de voo de combate futurista em primeira pessoa. O jogador pilota o
**VX-9 "Seraph"**, um caça antigravitacional com forma de nave espacial, sobre um planeta de terreno
procedural infinito: planícies, vales, cordilheiras nevadas, cânions profundos, lagos e litoral.

Dois modos:

| Modo | Descrição |
|------|-----------|
| **Voo Livre** | Exploração sem inimigos. Ideal para aprender os controles e apreciar o terreno. |
| **Combate** | Ondas sucessivas de caças inimigos com IA. A cada onda vencida, a próxima fica maior. |

## 2. Pilares de design

1. **Sensação de velocidade e escala** — terreno vasto, neblina atmosférica, céu físico, rastro de motor, FOV dinâmico.
2. **Voo responsivo** — modelo arcade-simulado: inércia rotacional, sustentação, arrasto, boost, freio aerodinâmico, efeitos de força G.
3. **Combate legível** — HUD holográfico, radar, caixa de alvo, indicador de tiro antecipado (lead), alerta de míssil.
4. **Inimigos inteligentes** — IA com máquina de estados (patrulha, perseguição, ataque, evasão, desvio de terreno), 3 níveis de dificuldade.
5. **Zero assets externos** — toda geometria, textura e som são procedurais → sem problemas de licença e carregamento instantâneo.

## 3. Tecnologia escolhida

| Item | Escolha | Motivo |
|------|---------|--------|
| Linguagem | **TypeScript** | Tipagem forte, refatoração segura, ótimo tooling. |
| Render | **Three.js (WebGL2)** | Motor 3D maduro, shaders customizados, pós-processamento (bloom, tone mapping ACES). |
| Build | **Vite** | Hot reload instantâneo, build de produção otimizado. |
| Ruído | **simplex-noise** | Base para FBM, ruído "ridged" e domain warping do terreno. |
| Áudio | **Web Audio API** | Síntese procedural: motor, canhão, mísseis, explosões, alertas, vento — com espacialização 3D. |
| Controles | Teclado + mouse + **Gamepad API** | Suporte a joysticks/controles de Xbox/PlayStation. |
| Plataforma | Navegador moderno (Chrome/Edge/Firefox) | Roda em qualquer PC, sem instalação. Pode ser empacotado em Electron/Tauri futuramente. |

## 4. Skills (competências) necessárias

- Programação gráfica 3D (matrizes, quaternions, shaders GLSL).
- Geração procedural (ruído, FBM, domain warp, erosão aproximada).
- Física de voo simplificada (sustentação, arrasto, inércia).
- IA de jogos (máquina de estados, perseguição com antecipação, desvio de obstáculos).
- Síntese de áudio (osciladores, ruído filtrado, envelopes, panner HRTF).
- UI/UX de HUD de aviação (pitch ladder, fita de rumo, radar).
- Otimização (chunks de terreno com LOD, instancing, pooling de objetos).

## 5. Arquitetura

```
src/
  main.ts                 Ponto de entrada
  core/      Game, Input (teclado/mouse/gamepad), Settings, utilidades matemáticas
  world/     Noise, Terrain (chunks + LOD + shader), Sky, Water, Vegetation, Clouds
  entities/  ShipModel (geometria procedural), FlightModel, Player, Enemy
  ai/        EnemyAI (máquina de estados), Difficulty
  combat/    Projectiles (plasma), Missiles (guiados), Flares, CombatSystem
  fx/        Particles, Explosions, Trails, PostFX
  audio/     AudioEngine (síntese procedural)
  ui/        HUD (canvas 2D holográfico), Menu, Radar
```

Fluxo por frame: `Input → Player/AI → FlightModel → Combat → Colisão → FX → Áudio → Câmera → Render → HUD`.

## 6. Fases de desenvolvimento

| Fase | Entrega | Verificação |
|------|---------|-------------|
| 0 | Planejamento e documentação (este arquivo) | Revisão do escopo |
| 1 | Projeto Vite + TS + Three.js, loop de jogo, input | Build sem erros, cena renderiza |
| 2 | Terreno procedural infinito, céu, água, neblina, vegetação | Visual no navegador, FPS, sem costuras |
| 3 | Nave do jogador, modelo de voo, cockpit 1ª pessoa, HUD básico, colisão com terreno | Voar pelo mapa, checar estabilidade |
| 4 | Armas (plasma, mísseis, flares), inimigos + IA (3 níveis), radar, mira, ondas | Combate jogável, acertos, mortes |
| 5 | Áudio procedural, explosões, partículas, bloom, menus e opções | Teste completo de jogabilidade |
| 6 | Testes finais, correção de bugs, otimização, documentação final | Checklist de QA |

Cada fase termina com: `tsc` sem erros → teste no navegador → correções → registro em `docs/04-DIARIO-DESENVOLVIMENTO.md`.
