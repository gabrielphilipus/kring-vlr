<div align="center">

# Kring VLR

### Painel Inteligente de Scrims, Análise de VODs por Visão Computacional e Caderno Tático para Valorant

[![Platform](https://img.shields.io/badge/Plataforma-Windows%2010%20%7C%2011-0078D6?logo=windows&logoColor=white)](https://github.com/gabrielphilipus/kring-vlr)
[![Release](https://img.shields.io/badge/Release-v1.3.0-brightgreen.svg)](https://github.com/gabrielphilipus/kring-vlr/releases)
[![Electron](https://img.shields.io/badge/Electron-39-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![OpenCV & ONNX](https://img.shields.io/badge/Computer%20Vision-OpenCV%20%2B%20RapidOCR-FF6F00?logo=opencv&logoColor=white)](https://opencv.org/)
[![Privacy](https://img.shields.io/badge/Dados-100%25%20Offline%20%26%20Local-blueviolet.svg)](#privacidade-e-seguranca-total)

<p align="center">
  <b>Kring VLR</b> é um ecossistema desktop híbrido desenvolvido para times amadores, semiprofissionais, analistas e criadores de conteúdo de Valorant.
  Ele combina coleta oficial via <b>API Local do Riot Client</b> (<code>analyzer.exe --riot-api</code>) e extração de vídeos gravados (VODs) via <b>Visão Computacional e OCR</b>, sincroniza abates, economia, dano e minimapa 2D calibrado em uma review interativa com <b>Board Tático</b>, gera relatórios enriquecidos para o Discord e facilita o compartilhamento de partidas entre companheiros de equipe.
</p>

[Baixar Instalador Windows (.exe)](#instalacao-rapida-para-jogadores-e-coaches) • [Principais Funcionalidades](#principais-funcionalidades) • [Como Compartilhar com o Time](#compartilhamento-de-scrims-em-equipe) • [Como Rodar do Código-Fonte](#execucao-para-desenvolvedores)

</div>

---

## Principais Funcionalidades

### 1. Arquitetura Híbrida de Coleta (API Local Riot + Vídeo OCR)
* **Modo API Local do Riot Client (`analyzer.exe --riot-api`, principal para scrims concluídas):** Lê o `lockfile` localmente em memória e consulta os endpoints internos da Riot (`match-history` custom e `match-details`) para extrair PUUID, Nick#TAG exatos, K/D/A, ACS, ADR, HS% de tiros, dano granular, economia por round, casts de habilidades (C/Q/E/X) e coordenadas 2D de kills, `Plant` e `Defuse`.
  * **Suporte a Coach / Observer:** Identificação automática de equipe pelo Elenco Aliado Fixo e botão para inverter o lado aliado antes da importação.
  * **Deduplicação e Vínculo Híbrido:** Evita duplicatas por `riotMatchId` (inclusive na importação de `.json`) e permite vincular um arquivo de vídeo local (`.mp4`/`.mkv`) após importar os dados oficiais.
* **Modo Análise de Vídeo (OpenCV / RapidOCR):** Mantido integralmente para treinos interrompidos (sem histórico oficial da Riot) e VODs externos (YouTube/Twitch), com reconciliação algébrica pelo Scoreboard ($K \le D$, $\sum \text{First Bloods} \in \{R, R-1\}$), killfeed por slot físico com tolerância a ressurreições e detecção de rounds ancorada na *Buy Phase*.

### 2. Review Interativa, Minimapa 2D Calibrado & Board Tático
* Player de vídeo local integrado com salto instantâneo para abates (`-3s` configurável), filtros por round/equipe/tipo, velocidade (0.5x a 2.0x) e **sincronização bidirecional** entre Timeline e Mapa 2D.
* **Minimapa 2D Calibrado & Métricas de Round:** Projeção exata das coordenadas do jogo sobre o minimapa dos 13 mapas do catálogo (com fallback proporcional offline), cartão interativo de detalhes (hover/clique em abates, `P` e `D`), filtros rápidos e abas de **Economia** (loadout/delta) e **Dano & Habilidades**.
* **Board Tático (estilo Paint):** Ferramentas **Mover**, **Seta**, **Círculo**, **Caneta livre**, tokens de agentes **ATK / DEF**, seletor de cores, `Desfazer`/`Limpar`, anexo direto nas **Anotações** (com botão **Abrir no Board**) e exportação para **Táticas**.
* **Placar do Treino Completo:** Exibe todos os jogadores com K/D/A, KAST%, HS% de abates e tiros, ACS, ADR, economia média, trades, clutches e casts de habilidades.

### 3. Compartilhamento de Scrims em Equipe
* **Exportação em Arquivo Único (`.json` / `kring-match-v1`):** O analista ou jogador grava e processa a partida uma única vez e clica em **Exportar Partida**.
* **Importação Instantânea:** Qualquer jogador ou coach do time clica em **Importar Partida** e carrega todos os 24 rounds, estatísticas e timeline em 1 segundo, **sem precisar ter o vídeo baixado e sem reprocessar nada**.

### 4. Dashboard Analítico & Relatórios para Discord
* Estatísticas completas: Winrate, K/D, KAST%, ACS, ADR, HS% de tiros, taxas de abertura (*First Kills* vs *First Deaths*), eficiência de trades, clutches, desempenho por mapa, agente e lado (Atacante vs Defensor), com agregação híbrida por `puuid` e mesclagem automática de histórico legado de vídeo.
* **Exportação p/ Discord em 1 Clique:** Formata automaticamente todo o resumo da scrim (placar, MVP, K/D/A, ACS/ADR, KAST%, métricas táticas e anotações) pronto para colar no canal do time.

### 5. Caderno Tático, Lineups e Treino Individual
* **Lineups:** Catálogo de pixels e execuções com instruções, fotos e suporte a colagem direta da área de transferência (`Ctrl + V`).
* **Gameplans & Táticas:** Registro de táticas padrão, rounds econômicos, pistol rounds e execuções pré-definidas.
* **Rotinas de Treino:** Checklist semanal de mira, deathmatch e treinos táticos com histórico de progresso.

---

## Instalação Rápida (Para Jogadores e Coaches)

Você **NÃO** precisa ter Python, Node.js nem ferramentas de compilação instaladas.

1. Acesse a aba de [**Releases no GitHub**](https://github.com/gabrielphilipus/kring-vlr/releases).
2. Baixe o instalador oficial: `Kring-VLR-Setup-1.3.0.exe`.
3. Execute o instalador. Ele configurará o aplicativo com atalhos na Área de Trabalho e Menu Iniciar, com todos os recursos e motores de visão embutidos. As atualizações futuras são gerenciadas automaticamente pelo próprio programa.

---

## Compartilhamento de Scrims em Equipe

```mermaid
flowchart LR
    A[" Analista / IGL <br/> Grava e Analisa "] --> B[" Exportar JSON <br/> Partida do Time "]
    B --> C[" Discord <br/> Canal do Time "]
    C --> D[" Jogador 1 <br/> Importa em 1s "]
    C --> E[" Jogador 2 <br/> Importa em 1s "]
    C --> F[" Coach <br/> Revisão Tática "]
```

1. **Para Exportar:** No card de qualquer partida analisada na biblioteca ou no player de Review, clique em **Exportar Partida**. O arquivo `kring-match-<mapa>-<data>.json` será baixado.
2. **Para Importar:** Abra a **Biblioteca de VODs** no Kring VLR, clique no botão **Importar Partida** no topo da página e selecione o arquivo recebido. A partida será imediatamente adicionada à sua biblioteca com todos os dados e métricas calculadas.

---

## Privacidade e Segurança Total

* **100% Local e Offline:** Suas estratégias, lineups, análises e gravações permanecem exclusivamente no seu computador. Nenhum arquivo ou frame de vídeo é enviado para servidores externos.
* **Backups Rotativos Automáticos:** O aplicativo realiza cópias de segurança automáticas com versionamento atômico para garantir que seus dados nunca sejam corrompidos em caso de queda de energia ou desligamento repentino.
* **Exportação Geral de Backup:** Acesse as configurações a qualquer momento para exportar um backup completo de toda a sua biblioteca.

---

## Execução para Desenvolvedores

Caso queira contribuir, auditar ou executar o projeto a partir do código-fonte:

### Pré-requisitos
* **Node.js:** Versão 20+ LTS (recomendado 22.x).
* **Python:** Versão 3.12+ (com pip adicionado ao PATH).
* **Git.**

### Passo a Passo

1. **Clone o repositório:**
   ```powershell
   git clone https://github.com/gabrielphilipus/kring-vlr.git
   cd kring-vlr
   ```

2. **Instale as dependências do Node:**
   ```powershell
   npm install
   ```

3. **Inicie o ambiente de desenvolvimento:**
   ```powershell
   npm run dev
   ```

4. **Compilar para produção (Vite):**
   ```powershell
   npm run build
   ```

### Gerar os Executáveis de Produção (.exe)

O script compila automaticamente o binário standalone do analisador (`analyzer.exe`) antes de gerar o instalador do Electron:

```powershell
# Gerar instalador NSIS completo (.exe instalável):
npm run dist:win

# Gerar versão portátil (.exe que roda sem instalar):
npm run dist:portable
```
Os arquivos finais serão gerados na pasta `release/`.

---

## Arquitetura do Sistema

```
kring-vlr/
├── src/                          # Interface Frontend (React 19 + Vite)
│   ├── components/
│   │   ├── common/               # Field, Modal, LightboxModal, MetricCard, etc.
│   │   └── vod/                  # InteractiveVodReviewModal, MatchTactical2DPanel, RiotImportModal, tacticalBoardModel
│   ├── constants/                # Calibrações de minimapas (mapCalibrations.js), navegação, táticas e treinos
│   ├── domain/                   # Regras de Negócio Puras (Matches, Stats com PUUID, Discord, Catálogo, Treinos)
│   ├── hooks/                    # Hooks Reativos (useAppData com auto-save/flush, useKeyPress)
│   ├── pages/                    # StatsPage, TrainingPage, CatalogManager e VetoSimulator
│   └── App.jsx                   # Biblioteca de VODs, Táticas, Lineups, Gameplans e Configurações
├── electron/                     # Camada Desktop (Electron 39)
│   ├── main.cjs                  # IPC (Análise de Vídeo, API Local Riot, Auto-Updater e Storage Atômico)
│   ├── preload.cjs               # ContextBridge Seguro (kringAPI)
│   └── migrations/               # Migração Segura de Schema de Dados (v3 -> v4)
└── analyzer/                     # Motor Standalone Híbrido (Python 3.12)
    ├── analyzer.py               # CLI (--riot-api + Pipeline OpenCV/OCR com lazy imports)
    ├── interpret.py              # Reconciliação Algébrica, KAST% e Consistência Tática
    ├── riot_api/                 # Lockfile, Client Local stdlib HTTP, Mapeamentos e Normalizer Unificado
    ├── templates/                # Gabaritos de Ícones (Headshots / HUD)
    └── build_exe.py              # Compilador Standalone via PyInstaller
```

---

## Privacidade e Segurança Total

Todo o processamento de vídeo (OpenCV + RapidOCR) e o armazenamento da sua biblioteca acontecem **100% localmente** no seu computador, sem telemetria nem envio de vídeos para servidores externos. Leia os detalhes completos na nossa [Política de Privacidade e Publicação (PRIVACY.md)](PRIVACY.md).

---

## Licença

Distribuído sob a licença **MIT**. Consulte o arquivo [LICENSE](LICENSE) para mais informações.

Valorant é uma marca registrada da Riot Games, Inc. Este projeto não é afiliado, endossado ou patrocinado pela Riot Games.
