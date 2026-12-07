// Maakt fictieve MICE-events om de kalender lokaal te testen.
// Gebruik: node test/maak-testdata.mjs > test/events.json
//          VANDAAG=2026-12-07 MICE_MOCK_FILE=test/events.json BEHEER_WACHTWOORD=test node scripts/sync.mjs
const ev = (id, status, datum, van, tot, zalen, extra = {}) => ({
  id, name: `Testevent ${id}`, status, client: { name: `Testklant ${id}` },
  datetime_start: `${datum} ${van}:00`, datetime_end: `${tot.startsWith('+') ? volgende(datum) + ' ' + tot.slice(1) : datum + ' ' + tot}:00`,
  location: { name: zalen[0] }, activities: zalen.map((z, i) => ({ id: id * 10 + i, location: { name: z } })), ...extra,
});
const volgende = d => new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10);
const events = [
  ev(1, 'confirmed', '2026-12-12', '18:00', '+04:00', ['Brouwzaal']),            // trouwfeest
  ev(2, 'option', '2026-12-19', '18:00', '+03:00', ['Machinezaal']),             // optie op machinezaal -> blokkeert combinatie
  ev(3, 'confirmed', '2026-12-10', '09:00', '12:00', ['Skybox King']),           // voormiddag -> deels
  ev(4, 'confirmed', '2026-12-10', '09:00', '17:00', ['Skybox Queen']),          // dag -> avond vrij? nee: 17+2=19u > 18u
  ev(5, 'Optie verlopen', '2026-12-17', '12:00', '14:00', ['Multifunk']),        // lunch in optie verlopen
  ev(6, 'request', '2026-12-11', '09:00', '23:00', ['Multifunk']),               // aanvraag telt niet
  ev(7, 'cancelled', '2026-12-11', '09:00', '23:00', ['Skybox King']),           // geannuleerd telt niet
  ev(8, 'confirmed', '2026-12-15', '10:00', '12:00', ['Skybox King'], { name: 'Teambuilding #heledag' }), // hele dag
  ev(9, 'finished', '2026-12-20', '14:00', '17:00', ['Skybox King & Queen']),    // combinatie King + Queen
  ev(10, 'Wachtlijst', '2026-12-22', '18:00', '23:00', ['Multifunk']),           // onbekende status -> bezet
  ev(11, 'confirmed', '2027-01-09', '19:00', '+04:00', ['Brouwzaal', 'Machinezaal']),
  ev(12, 'option', '2027-01-09', '09:00', '12:00', ['Skybox Queen']),
  ev(13, 'confirmed', '2026-12-18', '19:00', '+02:00', ['Atrium']),              // andere zaal: genegeerd
];
console.log(JSON.stringify(events, null, 1));
