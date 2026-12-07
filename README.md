# Beschikbaarheid zalen De Hoorn

Een openbare kalender met de beschikbaarheid van onze zalen, elke ochtend rond 9u automatisch bijgewerkt vanuit MICE Operations. Er is ook een interne beheerpagina met een wachtwoord.

- **Openbaar:** `https://<organisatie>.github.io/<repo>/`. Wil je de link meteen op één zaal laten openen, voeg dan `?zaal=king`, `queen`, `multifunk` of `brouw-machine` toe.
- **Beheer:** `https://<organisatie>.github.io/<repo>/beheer.html`

## Veiligheid

- Het script doet **alleen leesverzoeken (GET)** naar MICE. Er staat geen code in om iets aan te maken, te wijzigen of te verwijderen.
- De API-sleutel staat **alleen** als geheim in GitHub (`MICE_API_KEY`). Hij staat nooit in de code of in de gepubliceerde site.
- De openbare kalender bevat per zaal, per datum en per dagdeel alleen *vrij*, *optie* of *bezet*. Er staan geen namen, klanten of eventtypes in.
- De beheergegevens (verlopen opties met klantnamen) worden versleuteld (AES-256) met het beheerwachtwoord. Zonder dat wachtwoord zijn ze onleesbaar.
- De logboeken van GitHub Actions tonen alleen tellingen, statussen en zaalnamen, nooit klantgegevens.

## Eenmalige installatie (±15 minuten)

1. Maak op GitHub een nieuwe repository aan, bijvoorbeeld `beschikbaarheid`, en upload alle bestanden uit deze map. Upload ook de verborgen map `.github`.
   > Op een gratis GitHub-abonnement moet de repository **openbaar** zijn om GitHub Pages te gebruiken. Dat is geen probleem: er staan geen geheimen of klantgegevens in de code.
2. Ga naar **Settings → Secrets and variables → Actions → New repository secret** en maak deze twee aan:
   - `MICE_API_KEY`: de API-sleutel uit MICE (Beheer → Integraties → API keys)
   - `BEHEER_WACHTWOORD`: een sterk wachtwoord voor de beheerpagina, minstens 14 tekens
3. Ga naar **Settings → Pages** en kies bij *Source* voor **GitHub Actions**.
4. Ga naar **Actions → Beschikbaarheid bijwerken → Run workflow**. Na ongeveer een minuut staat de kalender online.
5. Open de beheerpagina en kijk bij **Controle** of de statussen en zaalnamen uit MICE goed herkend worden. Bekijk ook de log van de eerste run (Actions → de run → stap "Events ophalen"). Daar staan de veldnamen die MICE teruggeeft.

Daarna draait alles vanzelf, elke dag om 9u. Na een wijziging in MICE kun je ook altijd zelf stap 4 herhalen.

Een eigen adres, zoals `beschikbaarheid.dehoorn.eu`, stel je in via **Settings → Pages → Custom domain**, plus een CNAME-record bij je domeinbeheerder.

## Regels

| Status in MICE | Telt als |
|---|---|
| Aanvraag, Geannuleerd | telt niet mee |
| In optie, Optie verlopen | **In optie** (een tweede optie is mogelijk) |
| Bevestigd, Afgerond | **Niet beschikbaar** |
| Elke andere status | voor de zekerheid **niet beschikbaar**, en vermeld op de beheerpagina |

- **Dagdelen:** voormiddag 09–12, lunch 12–14, namiddag 14–18, avond 18–04.
- Een dagdeel is **vrij** als er geen event is dat, **met 2 uur speling** voor en na, het dagdeel raakt. Voorbeeld: een event van 9 tot 12 uur blokkeert de voormiddag en de lunch, want de speling loopt tot 14 uur. Namiddag en avond blijven vrij. Een avondfeest vanaf 18 uur blokkeert ook de namiddag.
- **Dagstatus:** alles vrij = *Beschikbaar*; een deel vrij = *Deels beschikbaar*; niets vrij maar wel opties = *In optie*; anders *Niet beschikbaar*.
- **Hele dag blokkeren:** zet `#heledag` in de eventnaam of in een (interne) notitie van het event in MICE. Alle dagdelen van die dag zijn dan bezet.
- **Brouwzaal en Machinezaal** vormen één eenheid: een event in een van de twee blokkeert beide.
- **Skybox King & Queen samen:** een MICE-ruimte waarvan de naam zowel King als Queen bevat, blokkeert beide skyboxen. Ze blijven wel apart zichtbaar in de kalender.
- De kalender toont vandaag tot en met 18 maanden vooruit. Voorbije data worden niet getoond.

Je past dit allemaal aan in `config.json`: dagdelen, speling, zaalnamen zoals ze in MICE staan, statussen, het kenmerk voor een hele dag en de links.

## Lokaal testen met fictieve data

```
node test/maak-testdata.mjs > test/events.json
VANDAAG=2026-12-07 MICE_MOCK_FILE=test/events.json BEHEER_WACHTWOORD=test node scripts/sync.mjs
cd _site && python3 -m http.server 8000   # open http://localhost:8000
```
