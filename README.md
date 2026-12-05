# Alpine AI Film Studio – signerade uppdateringar

Offentlig distributionskanal för Alpine AI Film Studio / Bra Grus. Första version: 0.5.0.

## Installation

Engångsinstallationen finns i `install/Alpine_OTA_Engangsinstallation.zip`. Den uppdaterar en befintlig Film Studio-installation på Mac och säkerhetskopierar programfilerna. Därefter finns Programuppdateringar i appen.

Filmer, projektdata, klippinstruktioner och privata signeringsnycklar ingår inte i detta repository. Endast programfiler distribueras.

## Uppdateringskanal

Klienten läser `updates/manifest.json`, verifierar Ed25519-signaturen mot den publika nyckel som installerades vid engångsinstallationen och kontrollerar SHA-256 för varje programfil. Versionsfilerna finns under `versions/`. Uppdateringarna använder GitHubs råfilsadresser.

Signeringsnyckeln är privat och får aldrig läggas i detta repository. Filen `signing-public.pem` är endast den publika verifieringsnyckeln.

## Status

Provversion. Automatiska lokala tester för installation, signaturer, filintegritet, återställning, omstart, tidslinje och förhandsvisningsstatus har gått igenom. Riktig filmrendering och installation på användarens Mac måste fortfarande verifieras.
