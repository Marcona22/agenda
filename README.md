# Agenda

La tua agenda attività come app installabile sull'iPhone e sul Mac, sincronizzata in tempo reale.

- **Dove vive l'app:** GitHub Pages (gratis), a un indirizzo tipo `https://tuonome.github.io/agenda/`.
- **Dove vivono i dati:** Supabase (gratis), un database privato. Ogni utente vede solo le proprie attività.
- **Come accedi:** con la tua email e un codice di 6 cifre. Niente password.
- **Senza rete:** l'app funziona lo stesso e invia le modifiche quando la connessione torna.

Tempo per la prima configurazione: circa 30 minuti. Servono solo il browser e un account email.

---

## 1. Crea il progetto Supabase

1. Vai su **supabase.com** → *Start your project* e registrati, con l'email che userai anche per l'app.
2. Crea il progetto con *New project*:
   - **Name:** `agenda`
   - **Database password:** clicca *Generate*, poi salvala nel portachiavi (non serve all'app, ma conservala).
   - **Region:** *Central EU (Frankfurt)*, la più vicina all'Italia.
   - Clicca *Create new project* e attendi un paio di minuti.
3. **Crea le tabelle.** Nel menu a sinistra apri **SQL Editor** → *New query*.
   - Apri il file `supabase/schema.sql` di questo progetto, copia tutto il contenuto e incollalo nell'editor.
   - Clicca **Run**. Deve comparire *Success. No rows returned*.
   - Se in futuro lo riesegui non succede nulla di male: lo script è fatto per essere ripetibile.
4. **Accesso con codice via email.** Vai in **Authentication → Sign In / Providers → Email** e controlla che siano così:
   - *Enable Email provider*: **attivo**;
   - *Confirm email*: **attivo**;
   - *Email OTP Length*: **6**;
   - *Email OTP Expiration*: 3600 secondi va bene.

   Salva.
5. **Fai scrivere il codice nell'email.** Di serie Supabase manda un link, ma sull'iPhone il link si aprirebbe in Safari e non nell'app installata. Per questo l'app usa il codice.
   - Vai in **Authentication → Emails → Templates**.
   - Apri il modello **Magic Link**:
     - *Subject*: `Il tuo codice per Agenda`
     - *Body*: sostituisci tutto con:

       ```html
       <h2>Agenda</h2>
       <p>Il tuo codice di accesso è:</p>
       <p style="font-size:28px;font-weight:600;letter-spacing:4px">{{ .Token }}</p>
       <p>Scade tra un'ora. Se non hai chiesto tu l'accesso, ignora questa email.</p>
       ```

     Salva.
   - Fai lo stesso con il modello **Confirm signup**. È quello che arriva al primo accesso di un indirizzo nuovo: stesso oggetto, stesso testo.
6. **Indirizzi dell'app.** In **Authentication → URL Configuration**:
   - *Site URL*: l'indirizzo GitHub Pages del passo 3, ad esempio `https://tuonome.github.io/agenda/`. Se non lo sai ancora, torna qui dopo.
   - *Redirect URLs*: aggiungi lo stesso indirizzo.

> **Limite delle email di Supabase.** Il servizio email incluso nel piano gratuito invia solo agli indirizzi del tuo team Supabase, cioè la tua email di registrazione, e solo poche email all'ora. Per te va bene.
>
> Per l'**account di prova** (serve a verificare che un secondo utente non veda i tuoi dati) aggiungi la seconda email al team: **Organization settings → Team → Invite**, e accetta l'invito da quella casella.
>
> Se un giorno vuoi accessi da indirizzi qualsiasi, configura un servizio SMTP tuo in **Authentication → Emails → SMTP Settings**. Resend, per esempio, ha un piano gratuito.

## 2. Collega l'app al tuo Supabase

1. In Supabase apri **Project Settings → API Keys**. Copia:
   - **Project URL**, tipo `https://abcdefgh.supabase.co`. Se non è qui, lo trovi in *Project Settings → Data API*.
   - la chiave **publishable**, che inizia con `sb_publishable_`. In alternativa va bene la chiave **anon** (scheda *Legacy*).
2. Nella cartella del progetto duplica `config.example.js` e chiama la copia **`config.js`**.
3. Apri `config.js` con TextEdit e sostituisci i due valori tra apici:

   ```js
   export const SUPABASE_URL = 'https://abcdefgh.supabase.co';
   export const SUPABASE_KEY = 'sb_publishable_...';
   ```

> **Queste due informazioni sono pubbliche** per come funziona Supabase: finiscono comunque nel browser di chi apre l'app. I tuoi dati li protegge il database (Row Level Security): chi non ha fatto l'accesso con la tua email non legge nulla.
>
> La chiave **service_role / secret**, invece, **non va mai** messa in `config.js` né caricata su GitHub: scavalca tutte le protezioni.

## 3. Pubblica l'app su GitHub Pages

1. Su **github.com** clicca **+ → New repository**.
   - *Repository name*: `agenda`.
   - Visibilità **Public**: GitHub Pages gratuito richiede un repository pubblico. Nel repository non c'è nessun dato personale e nessuna chiave segreta.
   - Clicca *Create repository*.
2. Nella pagina del repository clicca *uploading an existing file*.
   - Trascina **tutti i file e le cartelle** del progetto: `index.html`, `app.js`, `plan.js`, `cal.js`, `dnd.js`, `sync.js`, `style.css`, `config.js`, `config.example.js`, `sw.js`, `manifest.webmanifest`, `README.md` e le cartelle `icons` e `supabase`.
   - Clicca *Commit changes*.
3. Vai in **Settings → Pages**:
   - *Source*: *Deploy from a branch*;
   - *Branch*: `main`, cartella `/ (root)`;
   - clicca *Save*.
4. Dopo uno o due minuti, nella stessa pagina compare l'indirizzo, tipo `https://tuonome.github.io/agenda/`.
   - Se non l'hai già fatto, torna al punto 1.6 e inseriscilo in Supabase.

**Quando aggiorni l'app** (ricarichi file modificati), apri `sw.js` e aumenta il numero di versione: `const VERSION = 'v1'` diventa `'v2'`, poi `'v3'` e così via. In questo modo iPhone e Mac buttano la vecchia copia.

## 4. Installa l'app sull'iPhone (e sul Mac)

**iPhone**
1. Apri l'indirizzo GitHub Pages con **Safari**.
2. Tocca **Condividi** (il quadrato con la freccia) → **Aggiungi alla schermata Home** → *Aggiungi*.
3. Apri **Agenda** dalla Home: si apre a tutto schermo, con la sua icona.
4. Scrivi la tua email → *Invia codice* → copia il codice dall'email → *Entra*.
5. Da qui in poi resti collegato anche chiudendo l'app.

**Mac**
- Con Safari: apri l'indirizzo, poi **File → Aggiungi al Dock**.
- Con Chrome: icona di installazione nella barra dell'indirizzo.
- Accedi con la stessa email.

Un'attività creata su un dispositivo compare sull'altro in pochi secondi, senza ricaricare.

L'indicatore accanto alla data dice sempre come stanno le cose:
- **Sincronizzata**: tutto è sul server;
- **Offline – modifiche in attesa (n)**: n modifiche partiranno appena torna la rete;
- **Errore di sincronizzazione**: l'app riprova da sola. Puoi anche usare *Preferenze → Sincronizza ora*.

## 5. Porta le attività dalla vecchia versione

1. Apri la **vecchia** Agenda, quella dentro Claude → **Preferenze** → **Copia backup JSON**.
2. Incolla il testo da qualche parte, per esempio in una nota, per non perderlo.
3. Apri la **nuova** app → **Preferenze** → incolla il testo nel riquadro *Ripristina da backup* → **Importa** → **Conferma importazione**.
4. Il caricamento sul server avviene a blocchi di 200 attività. Alla fine compare *Importate N attività*.
   - Se sei offline, l'app le carica al ritorno della rete.
   - Importare due volte lo stesso backup non crea doppioni: le attività con lo stesso identificativo vengono sovrascritte.

## 6. Se Supabase mette in pausa il progetto

Sul piano gratuito Supabase **sospende i progetti che non ricevono richieste per circa una settimana**. Se usi l'app regolarmente non succede: ogni apertura conta come attività. Durante la pausa l'app mostra *Errore di sincronizzazione* e non scarica le novità; le modifiche fatte restano in attesa sul dispositivo.

Per riattivarlo:
1. Accedi a **supabase.com/dashboard** e apri il progetto `agenda`: è segnato come *Paused*.
2. Clicca **Restore project** e attendi qualche minuto.
3. Riapri l'app: le modifiche in attesa partono da sole.

I dati di un progetto in pausa non vengono cancellati subito. Supabase permette di ripristinarlo per un periodo limitato (oggi 90 giorni), quindi non lasciarlo sospeso troppo a lungo.

Per sicurezza, ogni tanto fai *Preferenze → Copia backup JSON* e conserva il testo.

## 7. Dopo aver creato i tuoi account

Quando hai fatto l'accesso con la tua email (ed eventualmente con quella di prova), puoi impedire a chiunque altro di crearsi un account. In **Authentication → Sign In / Providers** disattiva **Allow new users to sign up**. Tu continui ad accedere normalmente.

## 8. Aggiornamento: piano della giornata

Questa versione aggiunge gli appuntamenti e l'orario di lavoro. Il database ha bisogno di alcune colonne nuove. Rispetta quest'ordine:

1. **Prima il database.** In Supabase apri **SQL Editor** → *New query*.
   - Apri il file `supabase/migrations/002_day_planner.sql`, copia tutto e incollalo nell'editor.
   - Clicca **Run**. Deve comparire *Success*.
   - Se lo esegui due volte non succede nulla di male.
2. **Poi l'app.** Carica su GitHub i file nuovi, compreso `plan.js`.
   - In `sw.js` deve esserci `const VERSION = 'v3'` e `'./plan.js'` nell'elenco `FILES`. Nei file di questa versione è già così.

Se vedi **Database da aggiornare** accanto alla data, esegui la migrazione del passo 1. Le modifiche sono al sicuro sul dispositivo: partono da sole appena il database è aggiornato. Puoi anche usare *Preferenze → Sincronizza ora*.

Per un'installazione nuova basta `supabase/schema.sql`: contiene già le colonne nuove.

## 9. Aggiornamento: calendario e trascinamento

Questa versione aggiunge la vista **Mese**, il trascinamento delle attività e un calendario da vedere nell'app **Calendario** dell'iPhone e del Mac.

Il Mese e il trascinamento funzionano subito. Il calendario ha bisogno di una tabella nuova e di una funzione di Supabase. Rispetta quest'ordine:

1. **Prima il database.** In Supabase apri **SQL Editor** → *New query*.
   - Apri il file `supabase/migrations/003_calendar.sql`, copia tutto e incollalo nell'editor.
   - Clicca **Run**. Deve comparire *Success*.
   - Se lo esegui due volte non succede nulla di male: il link già attivo resta valido.
2. **Poi la funzione.** Apri **Edge Functions** → *Deploy a new function* → *Via Editor*.
   - Come nome scrivi **`agenda-ical`**.
   - Cancella tutto il codice di esempio. Al suo posto incolla il contenuto del file `supabase/functions/agenda-ical/index.ts`.
   - Clicca *Deploy function*.
3. **Spegni la verifica JWT.** Nella pagina della funzione apri la scheda **Details**.
   - Disattiva **«Enforce JWT Verification»** e clicca *Save changes*.
   - Senza questo passo il Calendario riceve un errore 401, perché non manda credenziali.
4. **Prova la funzione.** Apri nel browser questo indirizzo, con 64 zeri alla fine:

   ```
   https://<ref>.supabase.co/functions/v1/agenda-ical/0000000000000000000000000000000000000000000000000000000000000000.ics
   ```

   - Al posto di `https://<ref>.supabase.co` metti il tuo *Project URL*.
   - Deve rispondere **«Non trovato»** (404). Va bene così: quel link non esiste.
   - Se risponde 401 (*Missing authorization header* o *Invalid JWT*), la verifica JWT è ancora accesa. Torna al passo 3.
5. **Secrets: di solito non servono.** Aggiungine uno solo se la prova con un link vero risponde 503 e il log della funzione dice «rpc 401».
   - Apri **Edge Functions → Secrets** e aggiungi `AGENDA_SECRET_KEY`.
   - Come valore usa una chiave segreta `sb_secret_…` del progetto (*Settings → API Keys*).
   - Questa chiave resta solo in Supabase: non va mai in `config.js` né su GitHub.
6. **Poi l'app.** Carica su GitHub i file nuovi, compresi `cal.js`, `dnd.js` e la cartella `supabase/functions`.
   - In `sw.js` deve esserci `const VERSION = 'v4'` e `'./cal.js', './dnd.js'` nell'elenco `FILES`. Nei file di questa versione è già così.

**Iscriviti al calendario**

1. Nell'app apri **Preferenze** → *Calendario dell'iPhone e del Mac* → **Attiva il calendario**.
2. Tocca **Iscriviti nel Calendario** e conferma l'iscrizione nell'app Calendario.
3. Se il pulsante non apre il Calendario, tocca **Copia link** e poi:
   - **iPhone:** Impostazioni → App → Calendario → Account calendario → Aggiungi account → Altro → Aggiungi calendario sottoscritto. Incolla il link.
   - **Mac:** Calendario → Archivio → Nuova sottoscrizione calendario… Incolla il link. Scegli «Sul Mac» come posizione se non vuoi che passi da iCloud.
4. Ripeti sull'altro dispositivo. Il link è lo stesso: lo trovi in Preferenze anche lì.

**Da sapere**

- Il calendario è in sola lettura. Le modifiche si fanno nell'app.
- Contiene gli appuntamenti e le attività a ora fissa. Con la casella *Includi anche le attività senza orario* compaiono anche quelle, come eventi di un giorno intero con ☐.
- Sul Mac, l'iscrizione via iCloud passa dai server Apple e si aggiorna più lentamente.
- L'iPhone aggiorna il calendario secondo *Impostazioni → Calendario → Account → Scarica nuovi dati*.
- Il link funziona come una chiave. Se è finito in mani sbagliate, tocca **Cambia link**: il vecchio smette di funzionare. Poi rifai l'iscrizione nel Calendario con il link nuovo.
- Se in Preferenze vedi **Database da aggiornare: esegui la migrazione 003 in Supabase.**, esegui il passo 1.

Per un'installazione nuova basta `supabase/schema.sql`: contiene già la tabella del calendario. La funzione va comunque creata (passi 2–5).

---

## Note tecniche

- **Struttura:** HTML, CSS e JavaScript senza build. `@supabase/supabase-js` è fissato alla versione **2.119.0** da jsDelivr.
- **File:**
  - `app.js`: interfaccia e logica delle viste;
  - `plan.js`: funzioni pure senza DOM né rete (date, ricorrenze, piano della giornata, revisione, inserimento rapido);
  - `cal.js`: funzioni pure del Mese e del trascinamento (griglia, previsioni delle ricorrenze, carico del giorno, regole di rilascio e Annulla);
  - `dnd.js`: trascinamento con Pointer Events (pressione lunga al tocco, scorrimento automatico);
  - `sync.js`: accesso, cache locale, coda offline, Realtime, link del calendario;
  - `sw.js`: copia offline dell'app;
  - `supabase/schema.sql`: tabelle, vincoli, RLS, trigger, Realtime, tabella e funzioni del calendario;
  - `supabase/migrations/`: modifiche al database da eseguire una volta sui progetti già creati (`002_day_planner.sql`, `003_calendar.sql`);
  - `supabase/functions/agenda-ical/index.ts`: la funzione Edge che produce il file `.ics` per il Calendario. Un solo file senza import e senza segreti;
  - `tests/`: test di `plan.js`, `cal.js`, `dnd.js` e della funzione del calendario. Si eseguono con `node --test tests/` (Node 23.6 o successivo, che importa i file `.ts`). Non servono sul sito.
  - `tests/sql-check.mjs`: prova facoltativa del database con PGlite, fuori da `node --test`. Si esegue con `node tests/sql-check.mjs <percorso di pglite>/dist/index.js <schema.sql precedente>`.
- **Conflitti** (*last-writer-wins*): ogni modifica porta l'ora in cui è stata fatta sul dispositivo (`updated_at`). Il database scarta una modifica più vecchia di quella salvata e non accetta orari più avanti di 2 minuti rispetto al server. Gli scaricamenti incrementali usano invece l'ora del server (`synced_at`).
- **Cancellazioni:** le attività eliminate sono marcate con `deleted_at`, così la cancellazione arriva anche ai dispositivi rimasti offline.
- **Ricorrenze:** l'attività successiva ha un identificativo ricavato da quella completata. Completarla su due dispositivi produce comunque una sola riga.
- **Uscita:** *Esci da questo dispositivo* scollega solo il dispositivo corrente e cancella la sua copia locale. Gli altri dispositivi restano collegati.
