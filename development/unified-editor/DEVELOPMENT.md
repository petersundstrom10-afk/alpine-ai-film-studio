# Samlad redigering – utvecklingskandidat 2026-12-06

Utgår från publicerad 0.5.3 (8a0527004aeabde091197d4260456a95f367a47b).
Detta är en utvecklingskandidat, inte en signerad eller installerbar OTA-utgåva.

## Genomfört
- Tidslinjen, filmvisningen och AI-dialogen förblir huvudvy.
- Det befintliga registret ligger intill AI-dialogen. Samma sparade fil används.
- Programuppdateringar, felsökning och äldre verktyg ligger i Inställningar.
- Verkställ/Avbryt-knappar använder samma validerade dialogkommandon som text.
- GPT kan föreslå upp till 100 explicita trim/omit-ändringar, högst en per klipp.
- Servern tillämpar hela gruppen under ett lås, en revision och ett historiksteg.
- Felaktig grupp ändrar inga klipp. Ångra återställer hela gruppen.
- Ändrad tidslinje eller ändrat register gör ett väntande förslag ogiltigt.
- Markerat klipp begränsar fortfarande förslaget till det klippet.

## Validering
Kör node make-view.cjs, node verify-batch.cjs, node verify-view.cjs och
node verify-direct-player.cjs från denna mapp. Dessa tester är godkända.
verify-batch testar riktig tidslinjelagring/dialog men ersätter GPT-svaret med
ett kontrollerat provsvar. Inga privata filmer, direktiv eller data ingår.
verify-ui.cjs är förberett men kunde inte köras: Chromium-binären saknas i
körmiljön. Sätt CHROMIUM_PATH till en installerad Chromium för browser-test.

## Kvar före release
- Visuell granskning och verkligt GPT-anrop på Mac.
- Bildanalys är INTE ansluten till dialogen. UI och modellinstruktioner anger
  detta uttryckligen. Kandidaten är inte automatisk bildbaserad klippning.
- Anslut faktisk bildsekvensanalys med tidsstämplade observationer, kvalitet/
  osäkerhet och källreferenser. Lägg inte till påhittad bildanalys.
- Signering och OTA-publicering med den befintliga privata nyckeln; Macmiljön
  och nyckelfilen var inte tillgängliga under detta arbete. Ingen ny nyckel skapas.
- Kontrollera aktuell main och senaste release-tal före paketering. Ändra
  aldrig filer under redan publicerade versionskataloger.

Runtimeändringarna är begränsade till timeline.cjs, dialog.cjs och genererad
timeline.html; de ryms i den befintliga OTA-tillåtelselistan.
Befintlig main, manifest, filmer och projektdata har inte ändrats.
