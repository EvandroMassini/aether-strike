# AETHER STRIKE

**Simulador de combate aéreo futurista em primeira pessoa**, rodando no navegador com WebGL2.
Pilote o caça antigravitacional **VX-9 Seraph** sobre um planeta procedural infinito, com montanhas,
vales, cânions, mesetas, lagos e litoral, contra caças inimigos com IA em três níveis de dificuldade.

![stack](https://img.shields.io/badge/TypeScript-Three.js-informational) ![assets](https://img.shields.io/badge/assets-100%25%20procedurais-success)

## Como jogar

**▶ Jogar online:** https://evandromassini.github.io/aether-strike/ (Chrome, Edge ou Firefox no computador; clique na tela para capturar o mouse)

### Rodar localmente

Requisitos: **Node.js 18+** e um navegador moderno (Chrome, Edge ou Firefox) com WebGL2.

```powershell
npm install
```

```powershell
npm run dev
```

Abra **http://localhost:5173**. Para gerar a versão de produção (pasta `dist/`, pode ser hospedada em qualquer servidor estático):

```powershell
npm run build
```

```powershell
npm run preview
```

> Abrir o `index.html` diretamente pelo sistema de arquivos não funciona (o navegador bloqueia módulos/workers em `file://`). Use `npm run dev` ou `npm run preview`.

## Recursos

- **Terreno procedural infinito** (ruído multifractal com *domain warping*, cristas, vales glaciais, cânions com paredes em terraços e estratos de arenito, lagos e oceano), em *chunks* com 5 níveis de LOD gerados em **Web Workers**, com origem flutuante para precisão em distâncias ilimitadas.
- **Atmosfera física**: céu de espalhamento Rayleigh/Mie renderizado em cubemap (fundo + iluminação baseada em imagem), **neblina de altura com dispersão solar**, nuvens volumétricas em billboards iluminadas, oceano com reflexo do céu e brilho especular do sol, sombras dinâmicas.
- **3 mapas / horários**: Ares (tarde), Kepler (pôr do sol), Vesta (meio-dia), ou semente aleatória.
- **Modelo de voo arcade-simulado**: inércia rotacional, energia (subir custa velocidade, mergulhar ganha), arrasto induzido em curvas, deriva do vetor velocidade, perda de sustentação em baixa velocidade, força G (blackout/redout visual), boost e freio aerodinâmico.
- **Cockpit em primeira pessoa** com HUD holográfico completo (escada de arfagem, indicador de inclinação, fita de rumo, fitas de velocidade/altitude, altímetro radar, vetor de trajetória, mira de canhão com *lead*, caixa de alvo, círculo de trava, setas para alvos e mísseis fora da tela, radar giratório), câmera externa e olhar livre.
- **Painel de instrumentos** no cockpit com 3 telas multifunção ao vivo (sistemas/armas, radar tático/alvo, navegação com horizonte artificial) e luzes de alerta.
- **Armas**: canhão de plasma com superaquecimento, mísseis guiados com trava, flares que despistam mísseis. **Munição finita ou infinita.**
- **3 tipos de inimigo** (Wraith, Talon, Warden) com **IA de máquina de estados**: percepção limitada por tempo de reação, perseguição com antecipação, ataque em rajadas, mísseis, evasão de ameaças, *extend*, desvio de terreno e separação entre aliados.
- **3 níveis de dificuldade**: Recruta, Veterano e Ás.
- **Áudio 100% sintetizado** (Web Audio API): motor com camadas, vento, canhão, mísseis, explosões com atraso pela distância, tons de trava e de alerta, motores inimigos espacializados em 3D (HRTF) com efeito Doppler, avisos por voz em **Português ou Inglês** (Arremeter/Pull up, Terreno, Míssil, Alvo travado, Estol...) com alarme GPWS sintetizado.
- **Pós-processamento**: bloom HDR, tone mapping ACES, vinheta, aberração cromática em impactos, desfoque radial no boost, granulação.
- **Gamepad** (layout padrão Xbox/PlayStation) com vibração.

## Controles

| Ação | Teclado / Mouse | Gamepad |
|------|-----------------|---------|
| Arfagem / rolagem | Mouse (joystick virtual) · ↑/↓ · ←/→ | Analógico esquerdo |
| Guinada | A / D | LB / RB |
| Acelerar / reduzir | W / S (ou Shift, R / F) | Analógico direito ↑↓ |
| Boost | Espaço (segurar) | A |
| Freio aerodinâmico | X (segurar) | Analógico direito ↓ forte |
| Canhão | Botão esquerdo · J | RT |
| Míssil | Botão direito · K | LT |
| Flares | E | B |
| Trocar alvo | Q · roda do mouse | Y |
| Câmera cockpit / externa | C | Select |
| Olhar ao redor | Botão do meio (segurar) + mouse | — |
| Zoom do radar | Z | D-pad ↑ |
| Pausa | Esc · P | Start |

O mouse funciona como um **joystick virtual**: o pequeno círculo no centro do HUD mostra a deflexão, que recentra sozinha.

## Publicação

O workflow `.github/workflows/deploy.yml` compila (`npm run build`) e publica a pasta `dist/` no GitHub Pages a cada push na branch `main`.

## Documentação

| Documento | Conteúdo |
|-----------|----------|
| [docs/01-PLANEJAMENTO.md](docs/01-PLANEJAMENTO.md) | Visão, tecnologia escolhida, competências, fases |
| [docs/02-GAME-DESIGN.md](docs/02-GAME-DESIGN.md) | Naves, armas, inimigos, IA, dificuldade, HUD, controles |
| [docs/03-ARQUITETURA.md](docs/03-ARQUITETURA.md) | Arquitetura técnica de cada sistema |
| [docs/04-DIARIO-DESENVOLVIMENTO.md](docs/04-DIARIO-DESENVOLVIMENTO.md) | O que foi feito em cada fase, bugs encontrados e corrigidos |
| [docs/05-QA.md](docs/05-QA.md) | Testes executados, resultados e limitações conhecidas |
