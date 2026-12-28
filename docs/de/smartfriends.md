# SmartFriends - Benutzerhandbuch

## Voraussetzungen

Um diesen Adapter korrekt verwenden zu können, müssen folgende Vorbereitungen getroffen werden:

- Gateway eingerichtet und IP-Adresse bekannt
- (Empfehlenswert) Eigenen Benutzer für den Adapter anlegen, damit es zu keinen Konflikten kommt
- Alle zu steuernden Geräte am Gateway registriert und konfiguriert

### Unterstützte Geräte

Der Adapter legt basierend auf den Daten vom Gateway automatisch die passenden States an.
Grundsätzlich sollten daher alle Gerätetypen unterstützt werden.

Stelle die Protokollstufe der Instanz vorübergehend auf `debug`, starte die Instanz neu und reproduziere den Fehler. Suche nach der lokalen Geräte-ID und `Device discovery`. Das Log zeigt technische Merkmale, Datenpunktzuordnungen und Gründe für übersprungene Geräte. Die Zusammenfassung zählt auch Master übersprungener Geräte. Auch bei unbekannten Geräten zeigt das Log verfügbare technische Kennungen, Funkstandard, Wertebereiche und bis zu zwölf Einträge pro Schalt- oder Auswahlliste. Es zählt herausgefilterte Optionen, ohne deren Freitext auszugeben. `missing` steht für fehlende Angaben, `unknown` für nicht freigegebene Inhalte. Regelmäßige Keepalives sind nur auf `silly` sichtbar. Bei bekannten Tasten wie `up`, `down` und `stop` enthält das Debug-Log den Datenpunktpfad und den numerischen Befehlscode. Prüfe vor dem Teilen, welche Schaltaktionen dadurch sichtbar sind. Stelle danach die vorherige Protokollstufe wieder her.

Falls Datenpunkte fehlen oder fehlerhaft sind, bitte ein Issue mit dem relevanten Auszug aus dem Debug-Log erstellen. Vor dem Teilen persönliche Daten und Zugangsdaten entfernen.

## Konfiguration

![Einstellungen des Adapters](img/adapter_settings.png)

### Verbindungsdetails

An dieser Stelle kann die jeweilige Adapter-Instanz konfiguriert werden. Zwingend nötig für die Funktionalität sind die Zugangsdaten (Benutzername und Passwort) und die IP-Adresse des SmartFriend-Gateways.

Fehlt der Gateway-Port, verwendet der Adapter den Standardport 4300. Bereits eingestellte Ports wie 4900 bleiben erhalten. Der Port muss eine ganze Zahl zwischen 1 und 65535 sein.

### Erweiterte Optionen

Diese Einstellungen müssen in der Regel nicht geändert werden, solange man eine SmartFriendsBox einsetzt. Bei Verwendung eines anderen kompatiblen Gateways müssen die Parameter entsprechend angepasst werden. Dazu die SmartFriends-App öffnen und folgende Schritte ausführen:

![Ermitteln der Gateway-Parameter - Schritt 1](img/find_gateway_parameters_1.png)
![Ermitteln der Gateway-Parameter - Schritt ](img/find_gateway_parameters_2.png)

Der Adapter verbindet sich weiterhin mit der eingetragenen IPv4-Adresse. Vor der Anmeldung prüft er standardmäßig die Zertifikatskette gegen die mitgelieferte Stamm-CA. Enthält das Serverzertifikat das Feld „Subject Alternative Name“ (SAN), muss die Adresse dort als IP-Eintrag stehen. Fehlt das Feld vollständig, prüft der Adapter stattdessen den exakten Zertifikatsnamen (CN) `homeserver`. Für Boxen mit diesem Zertifikatstyp musst du nichts ändern. Der gemeinsame Name unterscheidet allerdings nicht zwischen einzelnen Boxen.

Bei `ERR_TLS_CERT_ALTNAME_INVALID` prüfe die eingetragene Adresse und das Gateway-Zertifikat. Ein abweichender SAN wird auch bei passendem CN abgelehnt. Der Adapter deaktiviert die Prüfung niemals automatisch.

**SSL-Fehler ignorieren** ist standardmäßig deaktiviert. Bestehende Einstellungen bleiben erhalten. Mit dieser Ausnahme lässt der Adapter Verbindungen auch dann zu, wenn die Prüfung der Zertifikatskette oder der Identität fehlschlägt. Er protokolliert eine Warnung, weil sich ein Angreifer als Gateway ausgeben könnte.

## Objekte

Nachdem die Adapter-Instanz (X) erfolgreich (=grün) gestartet wurde, werden die Geräte inklusive Daten aus dem Gatewway abgerufen. Für jedes unterstützte Gerät (Y) wird ein separater Objekt-Knoten angelegt.
Dabei wird auf der oberen Ebene alle zugehörigen Funktionen unter einer Master-ID gruppiert. Darunter sind dann pro Funktion Child-Geräte (Z1...N) angelegt.

Meldet das Gateway ein neues Gerät, legt der Adapter es automatisch an, sofern beim Verbindungsaufbau eine unterstützte Gerätedefinition geladen wurde. Ein Neustart oder eine Konfigurationsänderung ist nicht nötig. Wiederholte Meldungen benennen bestehende Geräte nicht um, verschieben oder entfernen sie nicht.

Bei jedem Verbindungsaufbau gleicht der Adapter Grenzwerte, Einheiten, Auswahlmöglichkeiten und Tastenbefehle bestehender Datenpunkte mit dem Gateway ab. Dieser Abgleich der Metadaten lässt IDs, Werte, eigene Namen und History-Einstellungen unverändert.

### smartfriends.X.info

| ID         | lesbar | änderbar | Bemerkung                                 |
| ---------- | :----: | :------: | ----------------------------------------- |
| connection |   X    |    -     | Gibt den Verbindungsstatus zum Gateway an |

Der Adapter setzt `connection` erst nach erfolgreicher Gerätesynchronisierung auf `true`. Bei Fehler 72 fordert er die Listen einmal in derselben Sitzung erneut an. Schlägt die Synchronisierung weiterhin fehl, schließt er die Verbindung. Nach drei Wiederholungsversuchen im Abstand von jeweils 10 Sekunden wartet er vor jedem weiteren Versuch 30 Minuten. Bestehende Installationen benötigen keine Konfigurationsänderung.

Der Adapter verarbeitet gültige Geräte auch dann, wenn Anfangswerte oder Übersetzungen fehlen. Eine ausdrücklich leere Geräteliste ist gültig. Beim Wiederverbinden kann der Adapter auch ohne Geräteliste Werte für bekannte Geräte übernehmen. Enthält die Antwort weder eine ausdrücklich leere Geräteliste noch nutzbare Gerätedaten, versucht er es erneut. Fehlende Einträge führen nicht zum Löschen bestehender Objekte.

### smartfriends.X.gateway

| ID           | lesbar | änderbar | Bemerkung                            |
| ------------ | :----: | :------: | ------------------------------------ |
| hardwareName |   X    |    -     | Name des verwendeten Gateways        |
| macAddress   |   X    |    -     | MAC-Adresse des verwendeten Gateways |

### smartfriends.X.device.Y.Z1...N.info

| ID          | lesbar | änderbar | Bemerkung                           |
| ----------- | :----: | :------: | ----------------------------------- |
| designation |   X    |    -     | Gerätebezeichnung                   |
| deviceName  |   X    |    -     | Benutzerdefinierter Name des Geräts |
| typeClient  |   X    |    -     | Gerätetyp                           |

### smartfriends.X.device.Y.Z1...N.control

Diese States sind abhängig vom Gerätetypen.

#### Steuerstates (boolean)

Nur `true` löst einen Befehl aus. Danach setzt der Adapter den Taster auf `false` zurück.

| ID     | lesbar | änderbar | Bemerkung                      |
| ------ | :----: | :------: | ------------------------------ |
| on     |   -    |    X     | Gerät einschalten              |
| off    |   -    |    X     | Gerät ausschalten              |
| stop   |   -    |    X     | Gerät anhalten                 |
| up     |   -    |    X     | Gerät aufwärts bewegen         |
| down   |   -    |    X     | Gerät abwärts bewegen          |
| toggle |   -    |    X     | Zustand des Geräts invertieren |

#### Steuerstates (number)

Position, Helligkeit und Solltemperatur bleiben nach dem Senden unbestätigt (`ack: false`), bis das Gateway einen Wert meldet. Der Adapter bestätigt diesen Wert, auch wenn er vom Sollwert abweicht. Bestehende State-IDs bleiben unverändert.

| ID       | lesbar | änderbar | Bemerkung                              |
| -------- | :----: | :------: | -------------------------------------- |
| position |   X    |    X     | Gerät auf Position N bewegen (0...100) |
