# AETHER STRIKE — Documento de Game Design (GDD)

## Nave do jogador — VX-9 "Seraph"

Caça de asa delta com canards, dois motores de plasma e cockpit em bolha. Antigravidade parcial:
não estola, mas perde sustentação em baixa velocidade (cai lentamente).

| Atributo | Valor |
|----------|-------|
| Velocidade mín./cruzeiro/máx. | 60 / 220 / 380 m/s (boost: 560 m/s) |
| Taxa de rolagem | 3.2 rad/s |
| Taxa de arfagem (pitch) | 1.6 rad/s |
| Guinada (yaw) | 0.6 rad/s |
| Casco | 100 pontos |
| Escudo | 100 pontos, regenera 6/s após 5 s sem dano |
| Energia de boost | 100, consome 25/s, regenera 12/s |

## Armamentos

| Arma | Munição (modo finito) | Comportamento |
|------|-----|---------------|
| Canhão de plasma | 1200 disparos | Projéteis rápidos (1500 m/s), 9 de dano, cadência 14/s, superaquece se usado sem parar |
| Mísseis guiados "Lance" | 16 | Precisa de trava (alvo no cone de 20° por 1,2 s). Navegação proporcional. |
| Flares | 30 | Despista mísseis inimigos com probabilidade que depende da dificuldade |

Opção **Munição infinita** nas configurações (canhão ainda superaquece para manter o desafio).

## Inimigos

| Tipo | Descrição |
|------|-----------|
| **Wraith** | Interceptador leve e ágil, só canhão. |
| **Talon** | Caça multifunção, canhão + mísseis. |
| **Warden** (onda 4+) | Pesado, mais resistente, mísseis frequentes. |

### IA — máquina de estados
- **PATROL**: voa em circuito em torno de um ponto, procurando o jogador.
- **ENGAGE**: persegue o jogador com mira antecipada (lead) e mantém distância ideal.
- **ATTACK**: dentro do cone de tiro, dispara rajadas e, se tiver trava, lança míssil.
- **EVADE**: quando o jogador está atrás dele ou um míssil está chegando — curva quebrada, mudança de altitude, flares.
- **EXTEND**: afasta-se para reposicionar após passada (evita "dança circular" infinita).
- **Sempre ativo**: desvio de terreno (sondagem de altura à frente) e separação entre aliados.

### Dificuldade

| Parâmetro | Recruta | Veterano | Ás |
|-----------|---------|----------|----|
| Inimigos por onda (base) | 2 | 3 | 4 |
| Tempo de reação | 0.9 s | 0.45 s | 0.18 s |
| Erro de mira | 1.8° | 1.0° | 0.35° |
| Agilidade | 70% | 90% | 110% |
| Uso de mísseis | raro | moderado | agressivo |
| Uso de flares / evasão | 25% | 55% | 85% |
| Dano recebido pelo jogador | 60% | 100% | 130% |

## Avisos por voz
Português, Inglês ou desligado. Arremeter/Pull up (com alarme GPWS), Terreno, Altitude, Míssil disparado, Míssil próximo, Alvo travado, Alvo abatido, Escudo desativado, Casco crítico, Superaquecimento, Estol, Mísseis esgotados, avisos de onda.

## Painel de instrumentos (cockpit)
SYS·ARMAS · TAC·RADAR · NAV·ADI + faixa de luzes de alerta.

## HUD
- Pitch ladder, horizonte artificial, fita de rumo (heading), velocidade e altitude (barométrica e radar).
- Vetor de velocidade (flight path marker).
- Caixa de alvo + distância + indicador de tiro antecipado (pipper).
- Círculo de trava de míssil com tom sonoro progressivo.
- Setas de direção para alvos fora da tela.
- Radar circular (alcance 3/6/12 km), inimigos em vermelho, mísseis em amarelo.
- Barras de casco, escudo, boost, aquecimento; contadores de munição.
- Alertas: "PULL UP", "MISSILE", "LOW SHIELD", "OVERHEAT".

## Controles

| Ação | Teclado/Mouse | Gamepad |
|------|---------------|---------|
| Arfagem / rolagem | Mouse (ou ↑↓←→) | Analógico esquerdo |
| Guinada | A / D | Gatilhos de ombro (LB/RB) |
| Acelerar / desacelerar | W / S (ou Shift, R / F) | Analógico direito ↑↓ |
| Boost | Espaço (ou Tab) segurado | A |
| Disparar canhão | Botão esquerdo / J | RT |
| Míssil | Botão direito / K | LT |
| Flares | E | B |
| Trocar alvo | Q | Y |
| Câmera (cockpit / externa) | C | Select |
| Freio aerodinâmico | X | Analógico direito ↓ forte |
| Olhar ao redor | Botão do meio + mouse | — |
| Zoom radar | Z | D-pad ↑ |
| Pausa | Esc / P | Start |

## Terreno
Função de altura determinística por semente:
- **Continentalidade** (ruído de baixíssima frequência) decide mar/planície/montanha.
- **Montanhas**: ruído "ridged" multifractal com domain warp → cristas afiadas.
- **Vales**: suavização exponencial em altitudes baixas.
- **Cânions**: faixa de ruído |n| < limiar escava sulcos profundos com paredes íngremes e terraços.
- **Planaltos (mesas)**: degraus por quantização suave.
- Shader colore por altura, inclinação e ruído: areia, grama, floresta, rocha estratificada, neve.
- Chunks de 1024 m em 3 níveis de LOD, gerados incrementalmente (orçamento por frame).
- Vegetação instanciada (pinheiros) em encostas suaves.

## Balanceamento (Fase 8)
- Inimigos: velocidade máx. 330–370 m/s, boost 450–500 m/s **com energia limitada**; canhão 5,5–7 de dano por acerto (× dificuldade: 0,6 / 1,0 / 1,3); escudo regenera 3/s.
- Evasão contra tiro: uma reação por ameaça, recarga de 5–9 s.
