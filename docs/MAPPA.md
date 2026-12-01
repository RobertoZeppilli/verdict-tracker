# Mappa di Verdict

Come funziona Verdict: da cosa è fatto, cosa succede quando gira, quali comandi esistono e cosa
toccano. Il `README.md` dice come si usa; questo documento dice come funziona. Il perché di ogni
scelta sta negli ADR (`docs/adr/`) e in `GLOSSARY.md`, a cui si rimanda senza ricopiarli.

Verificato sul codice di `main` del 2026-12-01 (issue #273). Dove il codice e i documenti non
dicono la stessa cosa, qui vale il codice: vedi [Dove i documenti sono rimasti indietro](#dove-i-documenti-sono-rimasti-indietro).

## Le parti e chi parla con chi

```mermaid
flowchart LR
  subgraph PC["Il computer dello Sviluppatore"]
    CLI["npx verdict-tracker<br/>cli/"]
    APP["App Next<br/>server standalone su localhost"]
    DB[("verdict.db<br/>SQLite")]
    JSON["verdict.json<br/>Tecnologie seguite, vault"]
    VAULT["Vault Obsidian<br/>(facoltativo)"]
    BROWSER["Browser"]
  end
  subgraph EXT["Fuori"]
    GH["GitHub<br/>API e changelog"]
    NPM["npm registry"]
    MODEL["Modello<br/>chat completions di OpenAI<br/>Ollama di default"]
    HOOK["Webhook<br/>Slack o Discord"]
    REL["Release di GitHub<br/>verdict.db iniziale"]
    VERCEL["Vetrina su Vercel<br/>file statici"]
  end
  CATALOG["catalog/*.json<br/>il Catalogo"]

  CLI -->|primo avvio: scarica| REL
  CLI -->|avvia| APP
  CLI -->|apre| BROWSER
  BROWSER -->|pagine e /api| APP
  APP <--> DB
  APP <--> JSON
  APP -->|note delle Release con Intervento richiesto| VAULT
  APP -->|Rilevamento| GH
  APP -->|Rilevamento| NPM
  APP -->|Sintesi| MODEL
  APP -->|messaggi| HOOK
  APP -->|link nei messaggi e nelle note| VERCEL
  CATALOG -->|pnpm catalog:sync| DB
```

- **`npx verdict-tracker`** (`cli/verdict-tracker.mjs`): al primo avvio scarica il `verdict.db`
  della sua versione dalla Release di GitHub, poi avvia il server standalone di Next su
  `localhost:7357` (o una porta libera) e apre il browser su `/dashboard`. Ascolta solo su
  `localhost` (#239). ADR 0011.
- **L'app Next** (`src/app`, `src/modules`): pagine e tre API (`/api/detection`, `/api/follows`,
  `/api/notifications`) più una di test. Il proxy (`src/proxy.ts`) mette la lingua nel percorso
  (ADR 0012); `src/lib/trusted-request.ts` rifiuta le scritture che non vengono dall'app stessa.
- **`verdict.db`**: SQLite in `~/.verdict/` (`%LOCALAPPDATA%\verdict` su Windows), spostabile con
  `VERDICT_DATA_DIR`. Le migrazioni `.sql` di `src/modules/db/migrations/` si applicano all'apertura,
  in WAL. Contiene Catalogo, Release, Note di rilascio, Sintesi, Notifiche: tutto ricostruibile.
- **`verdict.json`**: accanto al database. È l'autorità per ciò che è solo tuo: le Tecnologie che
  segui con la Versione in uso, e la cartella del vault (#217, #244).
- **Il Catalogo** (`catalog/<slug>.json`): una Tecnologia per file, con le sue Fonti. ADR 0002, 0005.
- **Le Fonti**: GitHub (Release e changelog) e npm. Le chiama solo il server.
- **Il modello**: qualunque server con le chat completions di OpenAI, Ollama in locale di default
  (#280). Senza `VERDICT_MODEL` le Sintesi restano _In attesa_ e l'app gira lo stesso.
- **I webhook Slack/Discord**: li usa `sync --notify` o il webhook salvato in `/settings`.
- **La vetrina su Vercel**: lo stesso sorgente senza le parti che hanno bisogno di un server,
  esportato come file (#215). Vercel non costruisce dai push (`deploymentEnabled: false`): la
  pubblica il workflow Showcase.
- **Le Release di GitHub**: portano il `verdict.db` iniziale di ogni versione.

## I moduli

`src/modules/<modulo>/{domain,server,ui}`, import fra moduli solo dall'indice (ADR 0006). `domain`
è TypeScript puro e testato.

| Modulo | Cosa fa | Dipende da |
|---|---|---|
| `db` | Dove sta il file dati, apertura, migrazioni, colonne SQLite | nessuno |
| `i18n` | Lingue (inglese, italiano), dizionari, traduttore (ADR 0012) | nessuno |
| `summaries` | Prompt, scrittura e validazione della Sintesi, citazioni, valutazione | db, i18n |
| `releases` | Versioni, Rilevanza, Stato della sintesi, Cammino di upgrade, pagine e sitemap | db, i18n, summaries |
| `catalog` | Lettura e validazione di `catalog/*.json`, sync verso il database | db, i18n, releases |
| `detection` | Fonti (GitHub, npm), Rilevamento, Importazione iniziale, freschezza dei dati | catalog, db, releases |
| `follows` | Seguire, Versione in uso, `verdict.json`, vista del Catalogo | catalog, db, i18n, releases |
| `notifications` | Notifiche, campanella, webhook Slack/Discord, note nel vault | db, i18n, releases, summaries |
| `dashboard` | Verdetto, Posizione dello stack, Flusso, Digest settimanale | catalog, db, follows, i18n, releases, summaries |
| `landing` | La pagina d'ingresso: esemplare di Sintesi e vocabolario | catalog, i18n, releases, summaries |

```mermaid
flowchart BT
  db
  i18n
  summaries --> db & i18n
  releases --> db & i18n & summaries
  catalog --> db & i18n & releases
  detection --> catalog & db & releases
  follows --> catalog & db & i18n & releases
  notifications --> db & i18n & releases & summaries
  dashboard --> catalog & db & follows & i18n & releases & summaries
  landing --> catalog & i18n & releases & summaries
```

Il giro che lega i moduli non sta in un modulo ma in `src/lib/run-detection.ts` (`runOnce`), e
l'avvio in `src/instrumentation.ts`.

## I flussi

### Primo avvio

```mermaid
sequenceDiagram
  actor S as Sviluppatore
  participant CLI as npx verdict-tracker
  participant GH as Release di GitHub
  participant APP as Server Next
  participant DB as verdict.db
  participant J as verdict.json
  S->>CLI: npx verdict-tracker
  CLI->>CLI: Node 24 o più? cartella dati
  alt verdict.db non c'è
    CLI->>GH: GET /releases/download/vX.Y.Z/verdict.db
    GH-->>CLI: file (scritto in .download, poi rinominato)
  end
  CLI->>CLI: carica <cartella dati>/.env se c'è
  CLI->>APP: avvia server.js su localhost:7357
  APP->>DB: apre e applica le migrazioni
  APP->>J: allinea le Tecnologie seguite (se manca, la crea dal database)
  APP->>APP: scrive le note mancanti nel vault
  CLI->>S: apre il browser su /dashboard
```

Un download interrotto non lascia un file a metà: si scrive a parte e si rinomina solo alla fine.
Dal secondo avvio il file c'è e non si scarica niente. Codice: `cli/verdict-tracker.mjs`,
`cli/launch.mjs`, `src/instrumentation.ts`.

### Rilevamento e Refresh

```mermaid
flowchart TD
  A["Dashboard aperta<br/>POST /api/detection force:false"] --> S{"Ultimo Rilevamento<br/>6 ore fa o più?"}
  B["Bottone Aggiorna<br/>force:true"] --> R
  C["sync, sync --notify<br/>force:true"] --> R
  S -->|no| N["Niente: ran:false"]
  S -->|sì| R{"Un giro già in corso?"}
  R -->|sì| W["Aspetta lo stesso giro"]
  R -->|no| D["Rilevamento: Fonti, nuove Release,<br/>Rilevanza, Note di rilascio"]
  D --> SY["Sintesi In attesa<br/>(se c'è un modello)"]
  SY --> NO["Notifiche"]
  NO --> SL["Webhook Slack/Discord"]
  SL --> V["Note nel vault"]
  V --> P["Notifiche vecchie potate"]
  P --> REC["Rilevamento registrato<br/>(solo alla fine)"]
  REC --> RV["Pagine rivalidate"]
```

Una Tecnologia che fallisce non ferma le altre; un giro che si rompe a metà non viene registrato,
quindi la prossima apertura della Dashboard ci riprova. Codice: `src/lib/run-detection.ts`,
`src/modules/detection/server/detect-releases.ts`. Regole: ADR 0003, `GLOSSARY.md` (Rilevamento).

### Sintesi

```mermaid
stateDiagram-v2
  [*] --> Non_disponibile: nessuna Nota di rilascio
  [*] --> Non_generata: Digest, Storico o Anteprima scartata
  [*] --> In_attesa: altrimenti
  Non_disponibile --> Non_generata: le note arrivano dopo
  In_attesa --> In_corso: un giro la prende
  In_corso --> Pronta: il modello risponde e la Sintesi è valida
  In_corso --> Fallita: risposta non valida o note troppo lunghe
  In_corso --> In_attesa: credito finito o modello irraggiungibile
  In_corso --> In_attesa: ferma da più di 15 minuti
```

In codice: `unavailable`, `skipped`, `pending`, `processing`, `ready`, `failed`
(`src/modules/releases/domain/initial-summary-status.ts`). Le Sintesi si scrivono una alla volta,
nello stesso giro del Rilevamento (`generatePendingSummaries`). Quando un errore dice che la
prossima andrebbe uguale, tutte le restanti tornano _In attesa_. Da _Non generata_ a _In attesa_
si passa solo a mano, perché è l'unico passo che spende. `GLOSSARY.md` (Stato della sintesi).

### Notifiche

```mermaid
flowchart TD
  S["Sintesi conclusa<br/>Pronta, Fallita, Non disponibile, Non generata"] --> G["generateNotifications<br/>Release pubblicate negli ultimi 30 giorni,<br/>Tecnologie seguite"]
  K["sync --notify senza modello"] -.->|non aspetta la Sintesi| G
  G --> T[("notifications")]
  T --> BELL["La campanella<br/>GET/PATCH /api/notifications"]
  T --> DS["deliverSlack<br/>solo Release degli ultimi 7 giorni"]
  F["verdict-sync.json<br/>già mandate"] -.->|saltate| DS
  DS --> H["Slack o Discord"]
  DS --> ND[("notification_deliveries")]
  DS -->|delivered| F
```

Una Notifica nasce quando la Sintesi è conclusa, mai al Rilevamento (ADR 0003, ADR 0009). Si genera
due volte senza danni: gli indici unici della tabella ignorano il doppione. Il webhook viene da
`VERDICT_WEBHOOK_URL`, altrimenti da quello salvato in `/settings`. Con `sync --notify`, il file
`verdict-sync.json` ricorda cosa è già partito, per 30 giorni, così un database ricreato da zero non
rimanda le stesse Release. Codice: `src/modules/notifications/server/`, `cli/launch.mjs`.

### Le Tecnologie seguite fra `verdict.json` e il database

```mermaid
sequenceDiagram
  participant J as verdict.json
  participant APP as App
  participant DB as Tabella follows
  Note over APP: All'avvio del server e dopo pnpm catalog:sync
  APP->>J: legge
  alt il file non c'è
    APP->>DB: legge le Tecnologie seguite
    APP->>J: le scrive (prima volta)
  else il file non è valido
    APP-->>APP: avviso, la tabella resta com'è
  else il file è valido
    APP->>DB: porta la tabella a ciò che dice il file
    APP-->>APP: avvisa per gli slug fuori dal Catalogo
  end
  Note over APP: Quando segui o dichiari una versione nell'interfaccia
  APP->>DB: POST/PATCH /api/follows
  APP->>J: riscrive il file, tiene gli slug che non conosce e il vault
```

Il file è l'autorità; il database ne è una copia (#217). Gli slug sono ordinati, così un file tenuto
in un repository cambia di una riga per ogni Tecnologia seguita. Codice:
`src/modules/follows/server/state-file.ts`, `src/modules/follows/domain/state-file.ts`.

### La vita del file dati

```mermaid
flowchart LR
  P["verdict.db della Release precedente"] --> RW["Workflow Release<br/>catalog:sync"]
  RW --> N["verdict.db della Release nuova<br/>allegato al tag vX.Y.Z"]
  N --> I["Installazione<br/>primo avvio di npx verdict-tracker"]
  I --> L["verdict.db locale<br/>Sintesi col modello dello Sviluppatore"]
  N --> SW["Workflow Showcase<br/>catalog:sync, nessuna Sintesi"]
  SW --> V["Vetrina su Vercel"]
  N --> RW
```

Le Sintesi già pagate passano da una versione all'altra con il file, e non si ricomprano. La
vetrina mostra solo quelle già nel file (#283): le Release nuove le sintetizza ogni installazione
col suo modello. La prima Release con il file è stata creata a mano (README, "Pubblicare una
versione"). Il file si pubblica senza WAL (`wal_checkpoint(truncate)`, `journal_mode = delete`).

## I comandi

### `npx verdict-tracker`

| Comando | Cosa legge | Cosa scrive | Costa? |
|---|---|---|---|
| `verdict-tracker` | `verdict.db`, `verdict.json`, `<cartella dati>/.env`, le Fonti al Rilevamento | `verdict.db`, `verdict.json`, il vault | Solo se il modello è remoto |
| `verdict-tracker --version` | `package.json` del pacchetto | niente | No |
| `verdict-tracker sync` | come sopra, un Rilevamento forzato senza browser | `verdict.db`, il vault (non su un runner GitHub) | Solo se il modello è remoto |
| `verdict-tracker sync --notify` | come `sync`, più `verdict-sync.json` | come `sync`, più `verdict-sync.json` e i messaggi sul webhook | Solo se il modello è remoto |

Il primo avvio di qualunque comando, tranne `--version`, scarica il file iniziale. `sync` esce con
codice 1 se il webhook o il vault falliscono, così un run rosso nelle Actions lo segnala.

### Script di `package.json`

| Script | Cosa fa | Legge | Scrive | Costa? |
|---|---|---|---|---|
| `dev` | `next dev` | `verdict.db`, `.env.local` | `verdict.db` | Solo se il modello è remoto |
| `build` | Build dell'app che si installa | `verdict.db` (sitemap) | `.next/` | No |
| `build:static` | La vetrina, senza API, Dashboard, Impostazioni e proxy | `verdict.db` | `out/` (~10 min) | No |
| `start` | `next start` sulla build | `verdict.db` | `verdict.db` | Solo se il modello è remoto |
| `lint` | ESLint | sorgente | niente | No |
| `typecheck` | `next typegen` e `tsc` | sorgente | `.next/types` | No |
| `test` | Vitest, progetto `unit` | sorgente | niente | No |
| `test:integration` | Vitest, SQLite in memoria con le migrazioni vere | sorgente | niente | No |
| `test:e2e` | Playwright | l'app avviata | `test-results/` | No |
| `catalog:sync` | Catalogo nel file, allineamento di `verdict.json`, Rilevamento, Importazione iniziale | `catalog/`, Fonti | `verdict.db` | No, nessuna Sintesi |
| `notes:backfill` | Note di rilascio mancanti; senza `--apply` è una prova | Fonti | `verdict.db` con `--apply` | No |
| `summaries:pending` | Tutte le Sintesi _In attesa_, al massimo `SUMMARY_MAX_COUNT` | `verdict.db` | `verdict.db` | Sì, col modello remoto |
| `summary:try <slug> <version>` | Una Sintesi vera da leggere | `verdict.db` | `verdict.db` | Qualche centesimo col modello remoto |
| `summary:eval` | L'insieme di valutazione (#14) contro il modello; `--dry` non lo chiama | `eval/` | rapporto del giro | Decine di centesimi col modello remoto |
| `icons:sync` | Le icone delle Tecnologie da simple-icons | `simple-icons` | `src/modules/catalog/ui/technology-marks.ts`, `design/mocks/technology-marks.js` | No |
| `i18n:client-keys` | Quali messaggi arrivano al browser; `--check` in CI | la build | l'elenco delle chiavi | No |
| `secrets:client-check` | Nessuna chiave del modello in `.next/static` (#240) | la build | niente | No |
| `page:weight` | Peso di una prima visita, contro `next start` | `WEIGHT_BASE_URL` | niente | No |
| `pack:cli` | Il pacchetto npm in `dist/cli`: build standalone più `cli/` | build | `dist/cli` | No |

## I workflow

| Workflow | Quando parte | Cosa fa | Segreti |
|---|---|---|---|
| `ci.yml` (CI) | Ogni PR, push su `main` | Lint, typecheck, unitari; poi integrazione, `catalog:sync` su un file proprio, build, controllo chiavi e segreti nel client, e2e | `GITHUB_TOKEN` (quello del run) |
| `release.yml` (Release) | PR che toccano `cli/`, `src/` e la build; tag `v*` | Impacchetta una volta, installa e avvia su Linux, Windows, macOS. Al tag: file iniziale (quello della Release precedente più `catalog:sync`) allegato alla Release di GitHub, poi su npm lo stesso tarball provato | `NPM_TOKEN`; `github.token` |
| `showcase.yml` (Showcase) | Ogni giorno alle 5:17 UTC, a mano, push su `main` e PR che toccano la vetrina | Scarica il file dell'ultima Release, `catalog:sync`, toglie il WAL, manda sorgente e file a Vercel, che costruisce `build:static`. Le PR hanno un'anteprima, `main` va in produzione | `VERCEL_TOKEN`; `github.token` |
| `claude.yml` | Commento, review o issue che menzionano `@claude` | Claude Code risponde nella issue o nella PR | `CLAUDE_CODE_OAUTH_TOKEN` |
| `claude-code-review.yml` | Ogni PR aperta o aggiornata | Review automatica con commenti in linea | `CLAUDE_CODE_OAUTH_TOKEN` |
| `examples/verdict-notify.yml` | Da copiare nel repository dello Sviluppatore: ogni giorno alle 7:17 UTC o a mano | `npx verdict-tracker@latest sync --notify` con il file in cache, poi committa `verdict-sync.json` | `VERDICT_WEBHOOK_URL`; facoltativi `VERDICT_MODEL_URL`, `VERDICT_MODEL`, `VERDICT_MODEL_KEY` |

L'ordine del workflow Release conta: il file iniziale va sulla Release prima che il pacchetto vada su
npm, perché il comando lo scarica al primo avvio. L'esempio committa ogni giorno anche perché GitHub
sospende un cron dopo 60 giorni senza attività nel repository.

## Configurazione

Lo schema è in `src/env/parse-env.ts`, l'elenco commentato in `.env.example`.

| Variabile | Cosa fa | Sulla macchina dell'utente | In locale (sviluppo) | Segreti GitHub |
|---|---|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | URL pubblico, per link e metadati; unica obbligatoria | `http://localhost:7357`, fissato da `pack:cli` | `.env.local` | in chiaro in CI e Showcase |
| `NEXT_PUBLIC_STATIC_SITE` | `1` solo durante `build:static` | no | no, la mette lo script | no |
| `VERDICT_DATA_DIR` | Cartella del file dati | facoltativa, nella shell | facoltativa | in chiaro nei workflow |
| `VERDICT_MODEL_URL` | Server del modello, default Ollama su `localhost:11434/v1` | shell o `<cartella dati>/.env` | `.env.local` | facoltativo, nell'esempio |
| `VERDICT_MODEL` | Il modello; senza, nessuna Sintesi | shell o `<cartella dati>/.env` | `.env.local` | facoltativo, nell'esempio |
| `VERDICT_MODEL_KEY` | Chiave di un modello remoto; mai una chiave Admin | shell o `<cartella dati>/.env` | `.env.local` | facoltativo, nell'esempio |
| `VERDICT_MODEL_CONTEXT` | Contesto del modello in token; le note che non ci stanno sono rifiutate | shell o `<cartella dati>/.env` | `.env.local` | no |
| `GITHUB_TOKEN` | Alza il limite di GitHub oltre 60 richieste l'ora | facoltativa | facoltativa | il token del run |
| `VERDICT_WEBHOOK_URL` | Webhook Slack/Discord per `sync --notify`; vince su `/settings` | facoltativa | facoltativa | `VERDICT_WEBHOOK_URL` nell'esempio |
| `VERDICT_VAULT_DIR` | Vault Obsidian; vince su `/settings`; ignorata su un runner | facoltativa | facoltativa | no |
| `E2E_AUTH_SECRET` | Apre le rotte di test degli e2e; senza, rispondono 404 | mai | solo per gli e2e | generata nel job CI |

Segreti dei workflow del repository: `NPM_TOKEN`, `VERCEL_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`.

## Le regole che spiegano il perché

| Parte | Da dove viene |
|---|---|
| Rilevanza separata dalla Versione | ADR 0001 |
| Catalogo curato, Catalogo come codice | ADR 0002, ADR 0005 |
| Rilevamento e Sintesi separati; Notifica alla Sintesi conclusa | ADR 0003 |
| Moduli di dominio | ADR 0006 |
| Notifiche: campanella e canali | ADR 0009 |
| Open source, una copia per persona, file dati locale | ADR 0011 |
| Interfaccia in inglese e italiano | ADR 0012 |
| Nomi del dominio, Stato della sintesi, Rilevamento, Importazione iniziale, Notifica | `GLOSSARY.md` |
| Sei ore di freschezza, finestre di 30 e 7 giorni, `sync --notify` senza modello | `docs/DECISIONI.md` |

Gli ADR 0004 (monetizzazione), 0007 (Haiku via Batch API), 0008 (cinque lingue, in parte) e 0010 (lista
d'attesa) descrivono decisioni superate dagli ADR 0011 e 0012 e dalla #280.

## Dove i documenti sono rimasti indietro

Trovato scrivendo questa mappa, da sistemare a parte:

- `GLOSSARY.md` (Stato della sintesi) e il commento di `generatePendingSummaries` parlano ancora
  della Messages API e della chiave Anthropic. Dalla #280 il modello è un server con le chat
  completions di OpenAI.
- `src/modules/summaries/server/anthropic-writer.ts` non lo importa nessuno fuori dal suo test, e
  con lui `@anthropic-ai/sdk` in `package.json`.
- `CLAUDE.md` dice ancora "Conversione in corso", ma le issue della conversione sono tutte chiuse.
