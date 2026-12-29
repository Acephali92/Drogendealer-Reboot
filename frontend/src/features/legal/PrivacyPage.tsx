import { useTranslation } from 'react-i18next';
import { Address, LegalLayout, Section } from './LegalLayout';

/**
 * Datenschutzerklärung (Entwurf). Beschreibt, was dieses Frontend und das Backend laut
 * docs/api/API-CONTRACT.md tatsächlich verarbeiten. Vor dem Livegang rechtlich prüfen lassen.
 */
export function PrivacyPage() {
  const { t } = useTranslation();
  return (
    <LegalLayout title={t('legal.privacy')}>
      {(c) => (
        <>
          <Section title="1. Verantwortlicher">
            <Address c={c} />
            <p>
              E-Mail:{' '}
              <a className="text-brass hover:underline" href={`mailto:${c.email}`}>
                {c.email}
              </a>
            </p>
          </Section>
          <Section title="2. Grundsätze">
            <p>
              Dieses Spiel ist ein privates, nicht kommerzielles Projekt. Es gibt keine Werbung, keine
              Analyse- oder Tracking-Dienste und keine Cookies. Schriften und alle anderen Dateien werden vom
              eigenen Server ausgeliefert; beim Aufruf werden keine Daten an Dritte (etwa Google Fonts oder
              CDNs) übertragen.
            </p>
          </Section>
          <Section title="3. Welche Daten verarbeitet werden">
            <ul className="list-disc space-y-1 pl-5">
              <li>
                <strong className="text-ink">Kontodaten:</strong> E-Mail-Adresse, Benutzername, Passwort (nur
                als sicherer Hash) und der Zeitpunkt deiner Bestätigung, mindestens 18 Jahre alt zu sein.
              </li>
              <li>
                <strong className="text-ink">Spieldaten:</strong> Spielstand, Geld- und Handelsbuchungen,
                Inventar, Fahrzeuge, Reisen, Clan-Mitgliedschaft, Nachrichten und Benachrichtigungen. Bei
                Clan-Abstimmungen (Wahl des Paten, Misstrauensvotum) wird deine Stimme gespeichert; sehen
                kannst sie nur du, die anderen Mitglieder sehen nach dem Ende nur die Stimmenzahlen.
              </li>
              <li>
                <strong className="text-ink">Sitzungsdaten:</strong> Anmelde-Sitzungen mit Zeitpunkt,
                IP-Adresse und Browserkennung (User-Agent), um dein Konto vor Missbrauch zu schützen und
                Mehrfachkonten zu erkennen.
              </li>
              <li>
                <strong className="text-ink">Server-Protokolle:</strong> Um Fehler zu finden und den Betrieb
                zu sichern, protokolliert der Server Anfragen mit Zeitpunkt, angefragter Adresse und
                gegebenenfalls deiner Spieler-ID – ohne deine IP-Adresse.
              </li>
              <li>
                <strong className="text-ink">Begrenzung der Anfragen:</strong> Um zu viele Anfragen in kurzer
                Zeit zu bremsen, zählt der Server Anfragen je Konto und IP-Adresse (IPv4-Adressen vollständig,
                IPv6-Adressen gekürzt auf das Netzpräfix) für wenige Minuten. Diese Zähler liegen nur im
                Arbeitsspeicher und werden darüber hinaus nicht gespeichert.
              </li>
            </ul>
          </Section>
          <Section title="4. Zwecke und Rechtsgrundlagen">
            <p>
              Konto-, Spiel- und Sitzungsdaten verarbeiten wir, um dir das Spiel bereitzustellen (Art. 6 Abs.
              1 lit. b DSGVO). Sitzungsdaten, Server-Protokolle und die Zähler der Anfragenbegrenzung dienen
              außerdem der Sicherheit, der Missbrauchsabwehr und der Erkennung von Mehrfachkonten, damit sich
              niemand mit mehreren Konten einen unfairen Vorteil verschafft (berechtigtes Interesse, Art. 6
              Abs. 1 lit. f DSGVO).
            </p>
          </Section>
          <Section title="5. Speicherung im Browser">
            <p>
              Damit du angemeldet bleibst, speichert das Spiel einen Anmeldeschlüssel (Refresh-Token) sowie
              Benutzername und E-Mail-Adresse im lokalen Speicher deines Browsers (localStorage). Das ist für
              den Dienst technisch unbedingt erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG). Beim Abmelden wird der
              Eintrag gelöscht.
            </p>
            <p>
              Steckst du im Spiel in der Schuldenfalle, zeigt das Spiel höchstens einmal pro Woche einen
              kurzen Hinweis. Damit das klappt, speichert es im lokalen Speicher den Zeitpunkt der letzten
              Anzeige zu deiner Spieler-ID. Dieser Eintrag verlässt deinen Browser nicht und enthält keine
              weiteren Daten.
            </p>
          </Section>
          <Section title="6. Speicherdauer">
            <p>
              Deine Daten werden gespeichert, solange dein Konto besteht. Anmelde-Sitzungen laufen nach
              spätestens 30 Tagen ab. Wenn du dein Konto löschst, werden Konto- und Spieldaten gelöscht;
              Vermögen im Spiel verfällt dabei ersatzlos.
            </p>
            <p>
              IP-Adresse und Browserkennung deiner Anmelde-Sitzungen werden nach 7 Tagen gelöscht. Danach
              bleibt für weitere 30 Tage nur ein Prüfwert (Hash mit geheimem Server-Schlüssel), aus dem sich
              Adresse und Browserkennung nicht zurückrechnen lassen. Er dient allein dazu zu erkennen, ob
              mehrere Konten denselben Anschluss nutzen – ein Hinweis, kein Beweis (etwa in einer WG, im
              Uni-Netz oder im Mobilfunk). IPv6-Adressen werden dafür auf das Netzpräfix gekürzt. Abgelaufene
              Anmeldungen werden 30 Tage nach ihrem Ablauf ganz gelöscht, mit ihnen auch der Prüfwert. Löschst
              du dein Konto, wird alles sofort gelöscht. Die Prüfwerte sind Teil deines Datenexports.
            </p>
            <p>
              Damit ein Spielzug bei einem Verbindungsabbruch nicht doppelt gebucht wird, merkt sich der
              Server zu jedem Spielzug einen Schlüssel mit Zeitpunkt für 7 Tage.
            </p>
            <p>Server-Protokolle werden höchstens 7 Tage aufbewahrt und danach gelöscht.</p>
          </Section>
          <Section title="7. Empfänger und Hosting">
            <p>
              Eine Weitergabe an Dritte findet nicht statt. Das Spiel läuft auf einem eigenen Server
              {c.hostingProvider ? ` bei ${c.hostingProvider}` : ''}; mit dem Anbieter besteht, soweit
              erforderlich, ein Vertrag zur Auftragsverarbeitung.
            </p>
          </Section>
          <Section title="8. Deine Rechte">
            <p>
              Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung,
              Datenübertragbarkeit und Widerspruch (Art. 15–21 DSGVO). Einen vollständigen Export deiner Daten
              und die Löschung deines Kontos kannst du jederzeit selbst im Spiel unter <em>Konto</em>{' '}
              auslösen. Außerdem kannst du dich bei einer Datenschutz-Aufsichtsbehörde beschweren
              {c.supervisoryAuthority ? `, z. B. bei: ${c.supervisoryAuthority}` : ''}.
            </p>
          </Section>
          {c.lastUpdated && <p className="text-xs text-ink-faint">Stand: {c.lastUpdated}</p>}
        </>
      )}
    </LegalLayout>
  );
}
