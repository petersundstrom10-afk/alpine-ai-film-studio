# Sammanhållet GPT-arbetsflöde — överenskommen kravbild

1. Dina direktiv: befintliga registret styr längd, tempo, motiv, motorljud, musik, ortsnamn och hastighetsvisning. Projektspecifika tillägg kompletterar utan att tyst skriva över registret.
2. Analysera materialet: bildsekvenser, rörelse, ljud och tillgänglig GPS analyseras tillsammans. GPT använder faktisk analys och berättarkunskap. Osäkerhet, analysens täckning och skillnaden mellan observation och antagande visas.
3. Skapa klippning automatiskt: första utkastet byggs direkt i samma tidslinje; bortval, motiveringar och ångra ska finnas kvar.
4. Redigera genom dialog: en instruktion såsom att korta framkörning men bevara inbromsning utlöser riktad analys av relevant sekvens innan den genomförs. Exakta händelsegränser får inte gissas från enstaka stillbilder.
5. Granska och exportera: samma projekt/tidslinje driver direktvisning, manuell finputsning och slutfilmen, med tydlig skillnad mellan källvisning och renderade effekter.

## Kandidatens verifierade och kvarvarande delar

Automatikmotor, registerkoppling, käll- och revisionskontroll, en transaktion med ångra inklusive effektinställningar, analysproveniens och avbrott är implementerade och testade med simulerade bilduttag/modellsvar. Den använder tre stillbilder per klipp; det uppfyller INTE kravet på kombinerad sekvens-, rörelse-, ljud- och GPS-analys. Den är inte produktionspublicerad.

Kvar före helt sammanhållet arbetsflöde: analys av sekvenser/rörelse/ljud/GPS; strukturerade direktiv och projekttillägg; dialog som söker relevant sekvens och analyserar om; motiveringar/bortval tydligt i UI; automatisk renderad granskning av effekter; musik/text/GPS-effekter med riktig data; praktisk provfilm och verifierad export. Ingen ny betal-API får introduceras utan befintligt stöd.

Senaste publicerade OTA är 0.5.6. Ingen ny release ska påstås färdig på basis av de simulerade testerna.
