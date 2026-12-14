# Runner

App per trovare qualcuno che faccia una commissione: lo user pubblica un task (spesa, farmacia, ritiro, acquisti) con un compenso massimo, i runner si candidano proponendo il proprio prezzo, lo user sceglie. Il pagamento è protetto: si autorizzano compenso + budget prodotti, e si incassa solo lo scontrino reale più il compenso.

Specifica completa: [Specifica app Runner](https://claude.ai/artifact/6NfdVmcqgEiZtCLkrNtTms).

## Struttura

| Cartella | Cosa contiene |
| --- | --- |
| `src/app` | Schermate (Expo Router): accesso, Home, I miei task, Messaggi, Profilo, dettaglio task, pagamento, chat, recensione |
| `src/api`, `src/state`, `src/ui` | Client dell'API, sessione, componenti grafici |
| `server` | API Node (Hono + SQLite): account, task, offerte, pagamenti, prove, chat, recensioni, contestazioni |
| `shared` | Codice comune: tipi dell'API, regole su stati, importi, annullamenti e articoli vietati |
| `assets` | Icona e schermata di avvio, generate da `assets/source` con `node assets/source/variants.mjs` |

## Provarla con Expo Go

Serve Node 24 o superiore, e il telefono sulla stessa rete Wi-Fi del PC.

```powershell
npm install
npm --prefix server install
```

In un terminale avvia il server:

```powershell
npm run server
```

In un altro avvia Expo e inquadra il QR code con Expo Go:

```powershell
npx expo start
```

In sviluppo:

- **Accesso**: oltre ad Apple (iPhone), la schermata di accesso offre i profili demo **Giulia** e **Paolo**. Google funziona solo con una build dell'app, non in Expo Go.
- **Bot**: Marco e Sara (runner) fanno offerte sui task pubblicati a Milano entro pochi secondi; dopo il pagamento partono, caricano lo scontrino e consegnano da soli. Luca ha task aperti: candidati e lui accetta, paga, conferma e recensisce.
- **Pagamenti simulati**: nessun addebito reale; la schermata PayPal è finta.
- **SMS**: il codice di verifica del telefono compare nel terminale del server.
- Se il telefono non raggiunge il server, consenti a Node le connessioni in ingresso sulla porta 3100 nel firewall di Windows.

## Test

```powershell
npm test
```

```powershell
npm run server:test
```

## Cosa manca per la produzione

- PayPal Commerce Platform: approvazione come partner e prova dell'adattatore in sandbox (`server/src/payments.ts`, non ancora provato).
- Invio reale degli SMS di verifica.
- Ricerca di comuni, indirizzi e attività: oggi usa il server pubblico di Photon (OpenStreetMap), adatto solo allo sviluppo. In produzione serve un'istanza propria (`PHOTON_URL`) oppure Google Places, che conosce più negozi (`server/src/places.ts`).
- Verifica dell'identità dei runner e articoli con limite d'età (tabacco, alcolici), oggi bloccati.
- Client OAuth di Google e build EAS per l'accesso con Google.
- Pannello di amministrazione per contestazioni e segnalazioni (oggi c'è solo la rotta `/admin/disputes/:id/resolve`).
- Parere legale su termini d'uso e posizionamento come marketplace.
