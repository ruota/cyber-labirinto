<p align="center">
  <img src="assets/banner.svg" alt="Cyber Labirinto" width="100%">
</p>

<p align="center">
  <a href="https://github.com/cyber-labirinto/cyber-labirinto/actions/workflows/ci.yml"><img src="https://github.com/cyber-labirinto/cyber-labirinto/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT"></a>
  <img src="https://img.shields.io/badge/runtime%20dependencies-0-success.svg" alt="zero dipendenze">
  <img src="https://img.shields.io/badge/tests-122%20passing-brightgreen.svg" alt="test">
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PR-welcome-purple.svg" alt="PR welcome"></a>
</p>

[English](README.md) · **Italiano**

> **Non bloccare i bot. Fagli perdere tempo.**
>
> Cyber Labirinto è un livello di deception anti-bot per SaaS: agli agenti
> sospetti non viene detto "403". Vengono fatti entrare in un **finto SaaS
> infinito e casuale** — finti clienti, fatture, chiavi API, export e sitemap
> senza fine — mentre la tua applicazione vera continua a girare a piena
> velocità. Zero dipendenze a runtime, pochi microsecondi per richiesta,
> memoria e banda limitate.

---

## Perché un altro strumento anti-bot?

Bloccare un bot gli insegna a cambiare IP o User-Agent. Il rate limiting costa
un WAF e lascia comunque riprovare lo scraper. Un CAPTCHA chiede al bot di
risolvere un puzzle. **Un labirinto chiede al bot di lavorare per niente.**

| | Blocco / 403 | Rate limit | CAPTCHA / PoW | **Cyber Labirinto** |
|---|---|---|---|---|
| Ferma la richiesta | sì | ritarda | sfida | **no: gli dà dati falsi** |
| Insegna al bot a riprovare | sì | sì | sì | **no: 200 OK, contenuto plausibile** |
| Inquina i dataset rubati | no | no | no | **sì: dati 100% generati** |
| Rileva riuso di credenziali | no | no | no | **sì: honeytoken realistici + registro** |
| Funziona su API JSON | sì | sì | no | **sì: API JSON finte + paginazione infinita** |
| Costo CPU | basso | basso | medio | **~µs per richiesta, un solo timer** |
| Funziona con qualsiasi stack | vendor | vendor | vendor | **Node, Express, Fastify, Workers, Deno, Bun, Next.js, Nginx/OpenResty, Python ASGI/WSGI, reverse proxy** |

Ispirato a [Anubis](https://github.com/TecharoHQ/anubis),
[Krawl](https://github.com/BlessedRebuS/Krawl), Nepenthes, LaBrea, endlessh,
PHP-HTTP-Tarpit, antlion e altri — confronto dettagliato in
[docs/comparison.md](docs/comparison.md). La scommessa di Cyber Labirinto è
diversa: **la trappola è un prodotto credibile, non un muro.**

## Caratteristiche

- **Labirinto procedurale infinito, coerente come un'app vera** — ogni risposta
  deriva da un PRNG con chiave (secret del deployment, bot id opaco, URL,
  cursore): clienti, fatture, log, chiavi API, sessioni, file, sitemap, RSS
  casuali. Imprevedibile dall'esterno (nessun seed deducibile, nulla salvato),
  ma **la stessa URL rifetchata dà la stessa pagina**, numeri di pagina e totali
  restano coerenti, i tentativi di login scalano fino al lockout, il progresso
  dei job avanza e i poll sono monotoni.
- **Procedure finte ma credibili** — login falliti con tentativi decrescenti e
  lockout, anteprima email di reset, export CSV/NDJSON infiniti, sitemap a
  catena, false pagine WordPress/PHP/`.env`/`.git` che rispondono `200 OK` con
  segreti plausibili; date relative a oggi, brand combinatori, domini finti
  realistici.
- **Honeytoken senza marker rivelatori** — credenziali realistiche
  (`sk_live_…`, `AKIA…`, segreti AWS da 40 caratteri, password DB/JWT/SMTP,
  chiavi API `ak_live_…`) **sigillate con un tag keyed**: qualsiasi istanza che
  condivida il secret del deployment riconosce una credenziale riusata senza
  stato condiviso (il registro limitato resta solo come fast path; gli stream
  non registrano nulla, così un export da 2 MB non lo inonda). Riuso in qualsiasi
  punto della richiesta → blocco immediato. I link
  trappola invisibili vivono sotto un **namespace derivato dal secret**
  (`/_xxxxx/t/<id>`), con markup che varia per bot/pagina e nessun commento
  firma. I vecchi token `clh_` restano rilevati se li usi tu.
- **Poca CPU per design** — regex senza backtracking catastrofico, **un solo
  `setInterval`** per tutte le connessioni intrappolate, generatori tirati
  pigramente, pagine limitate a pochi KB, finestre `Set`/array limitate.
- **Risorse limitate** — budget globale di byte/secondo condiviso equamente
  (cursore round-robin rotante, niente starvation), tetti per connessione (byte
  e durata), massimo di tarpit concorrenti, store LRU+TTL con tetto rigido
  (50k record), coda webhook limitata. Rispetta la backpressure (`drain`).
- **Sicuro per gli umani veri** — le subresource statiche (`.js`, `.css`,
  immagini, font, …) e i preflight CORS `OPTIONS` non alimentano velocity,
  timing, path-diversity né il segnale cookie mancante, e il rapporto 404
  ignora gli asset: una pagina con 50 asset — anche dietro NAT — resta a
  punteggio 0. Probe e honeytoken su qualsiasi path restano rilevati.
- **Escalation, non ban istantaneo** — `pass → monitor → tarpit → block` con
  punteggio che decade nel tempo e durate di blocco esponenziali. Buoni bot
  dichiarati (Googlebot, Bingbot, uptime monitor) ammessi, con hook `verifyBot`.
- **Modalità shadow** — `mode: 'monitor'` non interferisce: registra solo cosa
  *avrebbe* fatto. Perfetta per tarare le soglie sul traffico reale.
- **Report** — eventi strutturati via `onEvent`, file JSONL, webhook a batch
  firmato HMAC-SHA256, metriche in formato Prometheus.
- **Multi-piattaforma** — un unico file di regole, adapter nativi per Node
  (`http`, Express, Fastify), Fetch API (Cloudflare Workers, Deno, Bun,
  Next.js), Python ASGI (FastAPI, Starlette, Django) e WSGI (Flask, Django),
  più reverse proxy autonomo e script Lua per OpenResty.
- **Zero dipendenze a runtime**, ESM, nessun build step, Node 18+.

## Come funziona

```mermaid
flowchart LR
    B[Bot] --> I[Identità<br/>botId = hash con chiave di IP+UA]
    I --> D[Rilevamento<br/>UA · probe · header · rate · timing · 404 · honeytoken]
    D --> S[Punteggio<br/>sospetto con decadimento, emivita 10 min]
    S -->|&lt; suspect| P[Passa<br/>+ iniezione honeypot]
    S -->|&gt;= suspect| M[Monitor<br/>passa + eventi]
    S -->|&gt;= tarpit| T[Tarpit<br/>finto SaaS / stream infinito]
    S -->|&gt;= block| X[Blocco per N minuti<br/>429 o pagina blackhole finta]
    T --> R[Labirinto<br/>pagine keyed · stato coerente · credenziali registrate]
    X --> E[Eventi · JSONL · webhook · metriche]
```

1. **Identità** — `botId` è un hash con chiave di IP e User-Agent (fiducia ai
   proxy configurabile). Di default nessun IP in chiaro viene salvato.
2. **Rilevamento** — euristiche economiche e ordinate: prima credenziali
   honeytoken e namespace trappola (istantanei), poi path di vulnerabilità/file
   segreti, User-Agent di automazione, contraddizioni browser/header, cookie
   mancanti, velocità, regolarità robotica degli intervalli, rapporto 404 e
   varietà dei path.
3. **Punteggio** — i pesi si sommano e decadono esponenzialmente (emivita per
   preset). Tre soglie: `suspect`, `tarpit`, `block`.
4. **Policy** — `pass`, `monitor`, `tarpit`, `block` (backoff esponenziale con
   tetto). La modalità monitor esegue la stessa logica senza interferire.
5. **Risposta** — pagine e stream derivano da un PRNG con chiave (secret del
   deployment, `botId` opaco, URL, cursore). Il bot non può dedurre il seed
   (secret casuale da 128 bit, input con chiave), ma rifetchando la stessa URL
   ottiene la stessa pagina, i cursori incorporano il numero di pagina più un
   tag con chiave e la paginazione è coerente. I link trappola sono deterministici
   per bot/pagina sotto il namespace derivato dal secret; i tempi sono jitterati;
   l'header `Server` resta quello del tuo stack salvo opt-in. Un cookie di prima
   parte opzionale (`identityCookie`) mantiene il punteggio se il bot ruota IP
   ma conserva i cookie.
6. **Report** — ogni escalation diventa un evento (con throttle per bot) che può
   finire su stdout, file JSONL, webhook firmato e contatori Prometheus.

## Avvio rapido

### Node / Express

```js
import express from 'express';
import { createLabirinto } from 'cyber-labirinto';

const lab = createLabirinto({ preset: 'balanced', secret: process.env.LABIRINTO_SECRET });
const app = express();
app.use(lab.middleware()); // gli umani passano, i bot entrano nel labirinto
app.get('/', (req, res) => res.send('<h1>Vero SaaS</h1>'));
app.listen(3000);
```

### Fastify

```js
import Fastify from 'fastify';
import { createFastifyLabirinto } from 'cyber-labirinto/adapters/fastify';

const { plugin } = createFastifyLabirinto({ preset: 'balanced', secret: process.env.LABIRINTO_SECRET });
const app = Fastify();
await app.register(plugin);
```

### Cloudflare Workers / Deno / Bun / Next.js (Fetch API)

```js
import { createFetchLabirinto } from 'cyber-labirinto/adapters/fetch';

const lab = createFetchLabirinto({ preset: 'balanced', secret: env.LABIRINTO_SECRET });

export default {
  async fetch(request, env) {
    const decision = lab.inspect(request);
    if (decision.action === 'pass' || decision.action === 'monitor') {
      return lab.wrap(await fetch(request), decision); // + honeypot
    }
    return lab.respond(decision, request); // pagine finte / stream / 429
  },
};
```

### Qualsiasi stack, zero modifiche al codice: reverse proxy

```bash
npx cyber-labirinto proxy --upstream http://127.0.0.1:3000 --port 8080
# oppure
docker build -t cyber-labirinto . && docker run -p 8080:8080 -e UPSTREAM=http://host.docker.internal:3000 cyber-labirinto
```

Punta Nginx/Caddy/Traefik su `:8080`. Funziona per PHP, Python, Java, Rails,
WordPress, Go — qualsiasi cosa. Vedi
[integrations/nginx/nginx.conf.example](integrations/nginx/nginx.conf.example).

### Python (ASGI / WSGI)

```python
from fastapi import FastAPI
from cyberlabirinto import LabirintoASGIMiddleware

app = FastAPI()
app.add_middleware(LabirintoASGIMiddleware, preset="balanced", secret="cambiami")
```

Flask/Django WSGI: `app.wsgi_app = LabirintoWSGIMiddleware(app.wsgi_app, preset="balanced")`.
Il pacchetto Python condivide `rules/detection.json` e `rules/fake_data.json`
con il core JS e copre rilevamento, escalation, pagine finte, export infiniti e
iniezione honeypot su ASGI.

### Prova la demo

```bash
npm run demo          # http://127.0.0.1:8099 — finto SaaS "Acme Analytics"
```

Aprila nel browser: funziona tutto. Martellala con curl:

```bash
for i in $(seq 1 8); do curl -s -o /dev/null -w "%{http_code} " http://127.0.0.1:8099/api/data; done; echo
# 200 200 200 429 429 429 429 429
```

```
[monitor] score=23 GET /api/data ua.curl,session.noCookies
[tarpit]  score=46 GET /api/data ua.curl,session.noCookies
[block]   score=92 GET /api/data ua.curl,session.noCookies
```

<p align="center"><img src="assets/demo.svg" alt="Demo: curl scala da monitor a tarpit a 429" width="820"></p>

La richiesta #2 ha risposto `200 OK` con una lista JSON di 25 finti clienti e un
`next_cursor`. La #3 un'altra pagina finta. La #4 `429` con `Retry-After`. Un
browser umano non vede nulla di tutto ciò.

## Configurazione

Le stesse opzioni dell'[README inglese](README.md#configuration): `preset`
(`gentle` | `balanced` | `strict` | `paranoid`), `mode` (`enforce` | `monitor`
| `off`), `secret`, `trustProxy` (`false` | `true` | numero di proxy),
`blockMode` (`deny` | `blackhole` | `tarpit`), `injectHoneypots`,
`allowVerifiedBots`, `verifyBot`, `allow`, `protectPaths`, `ignorePaths`,
`thresholds`, `tarpit` (`maxConcurrent`, `bytesPerSecond`, `chunkSize`,
`tickMs`, `maxDurationMs`, `maxBytesPerStream`, `pageDelay`), `webhook`
(`url`, `secret`, `batchSize`, `flushMs`), `logFile`, `onEvent`, `maxEntries`,
`ttlMs`, `includeIp`.

| Preset | suspect | tarpit | block | emivita | blocco base |
|---|---|---|---|---|---|
| `gentle` | 35 | 75 | 150 | 15 min | 10 min |
| `balanced` (default) | 20 | 45 | 90 | 10 min | 15 min |
| `strict` | 12 | 30 | 65 | 20 min | 30 min |
| `paranoid` | 8 | 20 | 45 | 30 min | 60 min |

La durata del blocco raddoppia a ogni recidiva fino a `blockMaxMs` (24 h).

### Segnali di rilevamento

| Segnale | Peso |
|---|---|
| Honeytoken: qualsiasi credenziale emessa dal labirinto in URL/header/cookie (lookup nel registro; anche `clh_…` legacy) | 150 |
| Namespace trappola derivato dal secret (`/<id>/…`, es. `/_k3J9x/…`) o link honeypot invisibile | 80 |
| Probe `path.*`: `.env`, `.git`, `wp-login`, `phpmyadmin`, backup, traversal, SQLi/XSS/JNDI, shell, actuator | 30–50 |
| UA di automazione: curl, wget, python-requests, Go-http-client, Java, node-fetch, Scrapy, HeadlessChrome, Playwright, scanner | 18–45 |
| Crawler AI: GPTBot, ClaudeBot, CCBot, Bytespider, PerplexityBot, Amazonbot, Applebot-Extended, Meta-ExternalAgent, … | 25 |
| UA browser senza `Accept-Language` / `Sec-Fetch-*` / `Accept-Encoding` o con `Accept: */*` | 6–10 ciascuno |
| UA mancante | 12 |
| Nessun cookie su navigazione/API (non su subresource statiche o preflight `OPTIONS`) | 5 |
| Velocità oltre 10 req/10 s (solo richieste non statiche) | +4 per extra, max 40 |
| Intervalli robotici (CV < 0.18 su ≥ 6 richieste) | 12 |
| Rapporto 404 > 50% dopo 5 richieste (asset ignorati) | 15 |
| Varietà path > 15 path distinti nelle ultime 20 | 10 |
| Finto "good bot" (dice Googlebot ma prova path sensibili, o `verifyBot` dice no) | 40 |

I pesi stanno in [`rules/detection.json`](rules/detection.json) e sono condivisi
tra core JS e Python.

## Cosa c'è dentro il labirinto?

Un client intrappolato che chiede `GET /` riceve un credibile back-office SaaS.
I path riconosciuti (tutti generati al volo, tutti `200 OK` salvo diversa
indicazione):

| Path | Cosa riceve il bot |
|---|---|
| `/`, `/dashboard` | Finta overview: MRR, clienti, attività, link |
| `/admin/users`, `/admin/users/:id` | Tabelle clienti infinite, profili, sessioni, chiavi API |
| `/login` (POST) | "Invalid email or password. N attempts remaining" + finti eventi di sicurezza |
| `/forgot` (POST) → `/email/preview` | Finto flusso di reset con link trappola |
| `/settings`, `/billing` | Finte chiavi API (`ak_live_…`), fatture, carta •••• 4242 |
| `/files`, `/logs` | File manager, tail di log con auto-refresh |
| `/search` | Risultati e cursor infiniti |
| `/api/v1/*` | Finta API JSON: lista utenti con `next_cursor` infinito, keys, token, health, search, `202 queued` su POST |
| `/export/users.csv`, `/export/invoices.csv`, `/api/v1/export` | **Stream infiniti a ritmo lento** (CSV / NDJSON) fino ai tetti |
| `/backup-*.zip`, `*.sql` | Finto dump SQL infinito con utenti e chiavi API finti |
| `/.env`, `/.git/config` | Segreti plausibili: `sk_live_…`, `AKIA…`, `whsec_…`, DB/SMTP/JWT |
| `/wp-login.php`, `/xmlrpc.php`, `/wp-json/wp/v2/users` | Esca WordPress |
| `/robots.txt` → `/sitemap-*.xml` | Path "segreti" disallow, catena infinita di sitemap index/urlset |
| `/feed.xml` | RSS infinito con `rel="next"` |
| `<trapPrefix>check`, `<trapPrefix>poll` (default `/_xxxxx/…`) | Finta sfida "Checking your browser" infinita, progresso monotono |
| Path sconosciuti | Finta pagina 404 con ricerca e link popolari |
| POST/PUT/PATCH/DELETE | "Processing request… queued job_…" con auto-refresh |

Ogni pagina HTML termina con un link honeypot invisibile (testo/stile variabili,
nessun commento). Ogni chiave API, segreto cloud o password emessa viene
registrata come honeytoken: se il bot ne *usa* una, la richiesta successiva è
bloccata subito.

**Casualità e determinismo:** il contenuto deriva da un PRNG con chiave
(`secret`, `botId` opaco, URL, cursore): un secret casuale da 128 bit per
deployment rende il seed non deducibile né riproducibile dall'esterno, mentre
chi rifetcha una URL vede gli stessi dati e numeri di pagina/totali coerenti. I
cursori sembrano `2.k3J9xQ2aBc` (numero pagina + tag con chiave); catene
sitemap/RSS e link trappola sono anch'essi con chiave. Il namespace trappola è
derivato dal secret, quindi un bot non può più hardcodare `/__cl/`. I brand sono
combinatori, le email usano domini finti o consumer (nessuna email viene mai
inviata) e gli IP vengono da range RFC 5737.

## Prestazioni

`npm run bench` (Node 24, singolo core, container):

| Operazione | Throughput |
|---|---|
| Rilevamento: navigazione umana | **~238.000 ops/s** |
| Rilevamento: bot bloccato (fast path) | **~756.000 ops/s** |
| Rilevamento: probe bot (`curl` + `/.env`) | **~38.500 ops/s** |
| Rendering pagina finta (random, ~5–10 KB) | **~8.000 pagine/s** |
| Generazione chunk di stream infinito | **~78.000 chunk/s** |

Heap dopo 650k operazioni miste: ~39 MB. Il tarpit usa **un solo timer** per
tutte le connessioni attive, un piccolo buffer per connessione e un budget
globale di byte. Un bot intrappolato riceve al massimo `chunkSize` byte per
tick: migliaia di bot costano meno di un singolo busy loop.

## Note di deployment

- **Dietro proxy/CDN** — imposta `trustProxy: 1` (numero di proxy fidati) così
  l'IP client viene letto da `X-Forwarded-For` da destra. L'adapter Fetch legge
  `CF-Connecting-IP`, `X-Real-IP`, poi la prima voce di `X-Forwarded-For`.
- **Secret stabile** — passa `secret` via env così più istanze derivano lo stesso
  `botId` e lo stesso brand. Senza, viene usato un secret casuale per processo.
- **Parti in shadow mode** — `mode: 'monitor'` registra cosa *sarebbe* successo;
  guarda gli eventi per un giorno, poi passa a `enforce`.
- **Ammissione dei tuoi client API** — `allow: (info) => info.headers['x-api-key'] === '…'`
  oppure `ignorePaths` per webhook/health check.
- **Fail-open** — qualsiasi errore interno in rilevamento/iniezione lascia
  passare la richiesta vera; gli errori di report vengono ignorati.
- **Timeout proxy/TLS** — gli stream lenti vivono fino a `maxDurationMs`
  (10 min): alza i read timeout del proxy (vedi esempio Nginx).
- **Più istanze** — lo store è in memoria per processo. Va benissimo per un
  tarpit (perdere un punteggio ritarda solo l'escalation); per stato condiviso
  servono sticky session o uno store esterno. Nessun requisito Redis.
- **Kubernetes / Docker** — vedi [docs/deployment.md](docs/deployment.md).

## Confronto

Vedi [docs/comparison.md](docs/comparison.md). In breve: Cyber Labirinto non è
un WAF, non è un CAPTCHA e non è un tarpit TCP. È un **livello di deception
HTTP** che si innesta nella tua app o le sta davanti, restituisce contenuti SaaS
finti e credibili con profondità infinita, e tiene risorse costanti mentre il
bot spreca il proprio budget.

## Sicurezza, etica, limiti

- Usalo su sistemi tuoi o che sei autorizzato a proteggere. Vedi [SECURITY.md](SECURITY.md).
- Non usarlo per intrappolare umani di proposito, crawler buoni verificati, o
  per causare danni. I limiti di risorse sono attivi di default: tienili attivi.
- Un bot determinato con browser reale, IP residenziali e ritmi umani può
  restare sotto soglia: è atteso. I preset `strict`/`paranoid`, `verifyBot` e
  l'hook `allow` aiutano. Non è una bacchetta magica.
- Il labirinto è **deception**: mai far finire clienti legittimi dentro. Parti in
  monitor mode, guarda gli eventi, tieni un hook `allow` per i partner API.
- Bypass, fail-open, privacy e note legali in [docs/threat-model.md](docs/threat-model.md).

## Roadmap

- [ ] Store esterno condiviso (Redis) per deployment multi-istanza
- [ ] Esempio filtro gRPC / Envoy
- [ ] Generatori di pagine finte aggiuntivi (GraphQL, WebSocket decoy)
- [ ] Adapter Go
- [ ] Cookie firmato di "pass" umano (proof JS)
- [ ] Helper tipizzati per Cloudflare Durable Objects

Idee e PR sono benvenuti — vedi [CONTRIBUTING.md](CONTRIBUTING.md).

## Test — cosa è realmente verificato

Tutto ciò che segue viene eseguito in CI a ogni push (`.github/workflows/ci.yml`).
Le voci marcate *locale* sono state eseguite anche nella sandbox di sviluppo.

| Area | Come è testata | Dove |
|---|---|---|
| Core JS (detector, scoring con decadimento, policy, store, labirinto, determinismo PRNG con chiave, coerenza, honeytoken sigillati cross-istanza, prefisso trappola derivato, sicurezza burst asset/NAT, variante per deployment, sincronia regole) | 92 test Node (`node --test`) | Node 18 / 20 / 22 / 24 (CI) |
| Adapter Node: `http` raw, middleware Connect/Express, iniezione honeypot (`writeHead`, gzip, oversize, chunked), 429, blackhole, blockMode tarpit, 40 stream concorrenti limitati, metriche | server HTTP locali reali | matrice Node |
| **Express 5** e **Fastify 5** | framework reali, richieste reali su localhost | matrice Node |
| Adapter Fetch | test con `Request`/`Response`/`ReadableStream` di Node, poi **server reali Bun 1.x e Deno 2.x** (`test-fixtures/*-server.ts`) | job Bun + Deno |
| Reverse proxy: passthrough HTTP, body, XFF, iniezione, trap, stream, health, metriche protette, **upgrade WebSocket** (pass + bloccato), shutdown pulito | upstream reale + socket raw | matrice Node |
| CLI: `version`, `help`, errori argomenti, `proxy` e `demo` lanciati come processi (login, escalation, stats) | spawn + HTTP | matrice Node |
| Reporter: ordine JSONL, batch webhook, firma HMAC-SHA256, retry dopo 500, drop coda, endpoint irraggiungibile | server HTTP locale | matrice Node |
| Contratto Dockerfile: il set di COPY basta a eseguire il proxy | directory temporanea + CLI | matrice Node + locale |
| Immagine Docker | `docker build` reale + container + health/umano/bot | job CI `docker` |
| Core Python + middleware ASGI/WSGI (iniezione honeypot su entrambi, stream, blackhole, block mode tarpit, credenziali sigillate, sicurezza burst asset) | 30 test pytest | Python 3.9 / 3.12 (CI) |
| Python con **FastAPI, Starlette, Flask, Django reali** (ASGI + WSGI) | app reali chiamate via entry point ASGI/WSGI | matrice Python |
| Script Lua OpenResty | test funzionali su runtime Lua embedded con `ngx` simulato (scoring, tarpit, honeytoken, AI crawler, blocco shared-dict + scadenza) + `luajit -bl` | matrice Python (lupa) + job `integrations` |
| Config Nginx di esempio | `nginx -t` con wrapper temporaneo | job CI `integrations` |
| Esempi TypeScript (`deno`, `bun`, `nextjs`, fixture) | `bun build --no-bundle` + fixture eseguite | job CI `runtimes` |
| Parità regole e dati finti JS ↔ Python | asserzioni di uguaglianza in entrambe le suite | entrambe |
| Lint | sintassi JS/TS, JSON, shell (`bash -n`), AST Python, sincronia regole | ogni job Node |

Copertura di `src/` (Node 24, `--experimental-test-coverage`, file generati esclusi):
**95,8% righe, 84,3% branch, 89,7% funzioni**; la CI fallisce sotto 90 / 75 / 85.

**Non coperto end-to-end (detto onestamente):**
- Runtime Cloudflare Workers: l'esempio Worker è solo colla sottile sopra
  l'adapter Fetch, testato su Node, Bun e Deno, ma non eseguito dentro `workerd`.
- Runtime Next.js: `examples/nextjs/middleware.ts` è solo controllato a livello di sintassi.
- OpenResty/Nginx live su traffico reale: config validata con `nginx -t`, logica
  Lua testata funzionalmente con `ngx` simulato; nessun E2E OpenResty.
- Soak/load test su scala internet: esistono solo il test dei 40 stream concorrenti
  e i micro-benchmark.

```bash
npm test                  # 92 test (Node 18+)
npm run test:coverage     # report copertura per src/
npm run lint              # sintassi JS/TS/JSON/SH/PY + sincronia regole
npm run check:integrations # nginx -t, luajit, esempi TS
npm run bench             # micro-benchmark
npm run demo              # finto SaaS demo su :8099
npm run test:python       # 30 test (pip install pytest fastapi starlette flask django lupa)
node scripts/build-rules.mjs  # rigenera copie JS/Python delle regole
```


## Licenza

MIT — vedi [LICENSE](LICENSE).

<p align="center"><sub>Costruito con zero dipendenze, un timer e un sacco di fatture finte.</sub></p>
